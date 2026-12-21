use std::fs::{File, Metadata};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

const CHUNK: usize = 64 * 1024;
const LINE_LIMIT: usize = 16 * 1024;
const PROBE: u64 = 64;

#[cfg(unix)]
fn identity(meta: &Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    (meta.dev(), meta.ino())
}

#[cfg(not(unix))]
fn identity(meta: &Metadata) -> (u64, u64) {
    meta.created().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|t| (t.as_secs(), t.subsec_nanos() as u64)).unwrap_or_default()
}

/// No open handle between polls. Rotation can replace the file while a server is running.
#[derive(Default)]
pub(crate) struct LogTail {
    id: (u64, u64),
    offset: u64,
    probe: Vec<u8>,
    pending: Vec<u8>,
    skip_existing: bool,
}

impl LogTail {
    /// Take the baseline before launch. Historical lines must never trigger readiness.
    pub(crate) fn at_end(path: &Path) -> Self {
        let mut cursor = Self::default();
        if let Err(err) = cursor.skip_to_end(path) {
            cursor.skip_existing = err.kind() != io::ErrorKind::NotFound;
        }
        cursor
    }

    fn skip_to_end(&mut self, path: &Path) -> io::Result<()> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        self.id = identity(&meta);
        self.offset = meta.len();
        let len = self.offset.min(PROBE);
        file.seek(SeekFrom::Start(self.offset - len))?;
        self.probe.resize(len as usize, 0);
        file.read_exact(&mut self.probe)?;
        self.skip_existing = false;
        Ok(())
    }

    /// Return complete lines and whether there is more data to drain immediately.
    pub(crate) fn read(&mut self, path: &Path) -> io::Result<(Vec<String>, bool)> {
        if self.skip_existing {
            self.skip_to_end(path)?;
        }
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        let id = identity(&meta);
        let mut reset = id != self.id || meta.len() < self.offset;
        if !reset && !self.probe.is_empty() {
            // copy-truncate can regrow past the old offset between polls.
            let len = self.probe.len();
            file.seek(SeekFrom::Start(self.offset - len as u64))?;
            let mut bytes = [0u8; PROBE as usize];
            file.read_exact(&mut bytes[..len])?;
            reset = bytes[..len] != self.probe;
        }
        if reset {
            *self = Self { id, ..Default::default() };
            file.seek(SeekFrom::Start(0))?;
        }
        if self.offset == meta.len() {
            return Ok((Vec::new(), false));
        }
        let mut bytes = Vec::new();
        file.take(CHUNK as u64).read_to_end(&mut bytes)?;
        self.offset += bytes.len() as u64;
        self.probe.extend_from_slice(&bytes);
        self.probe.drain(..self.probe.len().saturating_sub(PROBE as usize));

        let mut lines = Vec::new();
        for byte in bytes {
            if byte == b'\n' || self.pending.len() == LINE_LIMIT {
                let line = String::from_utf8_lossy(&self.pending);
                let trimmed = line.trim_end();
                if !trimmed.is_empty() {
                    lines.push(trimmed.to_owned());
                }
                self.pending.clear();
            }
            if byte != b'\n' {
                self.pending.push(byte);
            }
        }
        Ok((lines, self.offset < meta.len()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn tail_skips_history_joins_partial_utf8_and_handles_rotation_and_regrowth() {
        let path = std::env::temp_dir().join(format!("asm-tail-{}-{:?}.log", std::process::id(), std::thread::current().id()));
        std::fs::write(&path, b"old readiness\n").unwrap();
        let mut cursor = LogTail::at_end(&path);
        let append = |bytes: &[u8]| File::options().append(true).open(&path).unwrap().write_all(bytes).unwrap();
        append(b"new\r\npart\xc3");
        assert_eq!(cursor.read(&path).unwrap().0, ["new"]);
        append(b"\xa9\n");
        assert_eq!(cursor.read(&path).unwrap().0, ["parté"]);
        assert!(cursor.read(&path).unwrap().0.is_empty());
        std::fs::write(&path, b"short\n").unwrap();
        assert_eq!(cursor.read(&path).unwrap().0, ["short"]);
        std::fs::write(&path, b"longer-after-truncate\n").unwrap();
        assert_eq!(cursor.read(&path).unwrap().0, ["longer-after-truncate"]);
        let old = path.with_extension("old");
        std::fs::rename(&path, &old).unwrap();
        assert!(cursor.read(&path).is_err());
        std::fs::write(&path, "fresh\n".repeat(50000)).unwrap();
        let mut count = 0;
        loop {
            let (lines, more) = cursor.read(&path).unwrap();
            assert!(lines.len() <= CHUNK / 6 + 1);
            count += lines.len();
            if !more { break; }
        }
        assert_eq!(count, 50000);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_file(old).unwrap();
    }
}
