use super::*;
use std::fs::OpenOptions;

/// An immutable recovery journal and byte-for-byte safety copies live beside
/// the archive. Staged replacements live beside targets for atomic renames.
#[derive(Serialize, Deserialize)]
struct Entry {
    destination: PathBuf,
    original: Option<Fingerprint>,
    replacement: Fingerprint,
    staged: PathBuf,
}
fn temporary(path: &Path) -> PathBuf {
    path.with_file_name(format!(".asm-{:016x}.stage", rand::random::<u64>()))
}

fn safe_target(path: &Path) -> Result<(), String> {
    if !path.is_absolute() || path.components().any(|p|matches!(p,std::path::Component::ParentDir)) {
        return Err("Destination must be an absolute, normalized path".into());
    }
    for ancestor in path.ancestors() {
        match ancestor.symlink_metadata() {
            Ok(m) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if m.file_attributes() & 0x400 != 0 {return Err("Restore path crosses a reparse point".into());}
                }
                if m.is_symlink() || (path==ancestor && !m.is_file()) {
                    return Err("Restore path is a link or not a regular file".into());
                }
            }
            Err(e) if e.kind()==std::io::ErrorKind::NotFound => (),
            Err(e)=>return Err(err(e)),
        }
    }
    Ok(())
}

fn copy_verified(src: &Path, dest: &Path, expected:&Fingerprint) -> Result<(), String> {
    let mut out = File::create_new(dest).map_err(err)?;
    let copied = stream(File::open(src).map_err(err)?, &mut out)?;
    out.sync_all().map_err(err)?;
    drop(out);
    if copied!=*expected || fingerprint(dest)?!=*expected {
        return Err("Safety copy verification failed. No replacement authorized.".into());
    }
    Ok(())
}

fn revert(dir: &Path, files:&[Entry]) -> Result<(),String> {
    let mut errors = vec![];
    for (i,item) in files.iter().enumerate().rev() {
        let result=(||->Result<(),String>{
            let dest=&item.destination;
            safe_target(dest)?;
            let current=if dest.try_exists().map_err(err)? {Some(fingerprint(dest)?)}else{None};
            if current==item.original {return Ok(());}
            if current.as_ref()!=Some(&item.replacement) {
                return Err("Destination modified by another writer".into());
            }
            if let Some(original)=&item.original {
                let tmp=temporary(dest);
                copy_verified(&dir.join(i.to_string()),&tmp,original)?;
                fs::rename(&tmp,dest).map_err(err)?;
                if fingerprint(dest)?!=*original {return Err("Rollback verification failed".into());}
            }else{
                fs::remove_file(dest).map_err(err)?;
            }
            Ok(())
        })();
        if let Err(e)=result {errors.push(format!("entry {i}: {e}"));}
    }
    if !errors.is_empty() {
        return Err(format!("Rollback incomplete. Keep server stopped. Recovery journal {}: {}",dir.display(), errors.join(", ")));
    }
    fs::rename(dir.join("pending.json"),dir.join("rolled-back.json")).map_err(err)
}

pub(crate) fn commit_files(source:&Path, targets:&BTreeMap<String,PathBuf>, recovery:&Path, expected_hash:&str) -> Result<usize,String> {
    commit(source,targets,recovery,expected_hash,|_|Ok(()))
}

fn commit(source:&Path, targets:&BTreeMap<String,PathBuf>, recovery:&Path, expected_hash:&str, mut before_replace:impl FnMut(usize)->Result<(),String>) -> Result<usize,String> {
    if targets.is_empty(){return Err("No files match the restore selection".into());}
    let mut archive=File::open(source).map_err(err)?;
    use std::io::Seek;
    if stream(&mut archive,std::io::sink())?.sha256!=expected_hash {return Err("Archive changed since verification".into());}
    archive.rewind().map_err(err)?;
    let mut zip=ZipArchive::new(archive).map_err(err)?;
    let mut indices=BTreeMap::new();
    for i in 0..zip.len() {
        let f=zip.by_index(i).map_err(err)?;
        if f.is_dir(){continue;}
        let name=f.name().replace('\\',"/");
        check_relative(&name)?;
        if f.is_symlink() || indices.insert(name,i).is_some(){return Err("Duplicate or linked ZIP entry".into());}
    }
    let mut destinations=HashSet::new();
    for target in targets.values(){
        safe_target(target)?;
        if target==source || target.starts_with(recovery) || !destinations.insert(target.to_string_lossy().replace('\\',"/").to_lowercase()){
            return Err("Duplicate or overlapping restore destination".into());
        }
    }
    fs::create_dir_all(recovery).map_err(err)?;
    // Replay only journals whose destinations exactly match this trusted selection.
    // Never accept arbitrary destination paths from an archive or a journal.
    for dir in fs::read_dir(recovery).map_err(err)? {
        let dir=dir.map_err(err)?;
        if !dir.file_type().map_err(err)?.is_dir(){continue;}
        let pending=dir.path().join("pending.json");
        if !pending.try_exists().map_err(err)?{continue;}
        let files:Vec<Entry>=serde_json::from_reader(File::open(&pending).map_err(err)?).map_err(err)?;
        if !files.iter().map(|e|&e.destination).eq(targets.values()){
            return Err(format!("Unfinished recovery in {}. Repeat the original selection first.",dir.path().display()));
        }
        revert(&dir.path(),&files)?;
        return Err("Interrupted restore rolled back and verified. Review the original files before retrying.".into());
    }
    let dir=recovery.join(format!("restore-{:016x}",rand::random::<u64>()));
    fs::create_dir(&dir).map_err(err)?;
    let mut files=Vec::new();
    let mut staged=Vec::new();
    let result=(||->Result<usize,String>{
        for (i,(name,dest)) in targets.iter().enumerate() {
            let mut input=zip.by_index(*indices.get(name).ok_or("Missing selected entry")?).map_err(err)?;
            let original=if dest.try_exists().map_err(err)? {
                let fp=fingerprint(dest)?;
                copy_verified(dest,&dir.join(i.to_string()),&fp)?;
                Some(fp)
            }else{None};
            fs::create_dir_all(dest.parent().ok_or("No restore parent")?).map_err(err)?;
            let tmp=temporary(dest);
            let mut out=File::create_new(&tmp).map_err(err)?;
            staged.push(tmp.clone());
            let replacement=stream(&mut input,&mut out)?;
            out.sync_all().map_err(err)?;
            drop(out);
            if replacement.size!=input.size() || fingerprint(&tmp)?!=replacement {
                return Err("Extracted file failed verification".into());
            }
            files.push(Entry{destination:dest.clone(),original,replacement,staged:tmp});
        }
        let mut journal=OpenOptions::new().write(true).create_new(true).open(dir.join("journal.tmp")).map_err(err)?;
        serde_json::to_writer(&mut journal,&files).map_err(err)?;
        journal.sync_all().map_err(err)?;
        drop(journal);
        fs::rename(dir.join("journal.tmp"),dir.join("pending.json")).map_err(err)?;
        let applied=(||->Result<(),String>{
            for (i,entry) in files.iter().enumerate() {
                before_replace(i)?;
                safe_target(&entry.destination)?;
                let current=if entry.destination.try_exists().map_err(err)? {Some(fingerprint(&entry.destination)?)}else{None};
                if current!=entry.original {return Err("Destination changed during restore".into());}
                fs::rename(&entry.staged,&entry.destination).map_err(err)?;
                if fingerprint(&entry.destination)?!=entry.replacement {return Err("Commit verification failed".into());}
            }
            fs::rename(dir.join("pending.json"),dir.join("completed.json")).map_err(err)?;
            Ok(())
        })();
        if let Err(e)=applied {
            revert(&dir,&files)?;
            return Err(format!("Restore failed. Original files restored and verified: {e}"));
        }
        Ok(files.len())
    })();
    for path in staged {if path.exists(){let _=fs::remove_file(path);}}
    result
}
