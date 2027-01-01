import { useEffect } from 'react';
import { UpdateDialog, refreshUpdateState, manualCheckForUpdates } from '../UpdateChecker';

interface AppUpdateModalProps { isOpen: boolean; onClose: () => void; autoCheckOnMount?: boolean; }
export default function AppUpdateModal({ isOpen, onClose }: AppUpdateModalProps) {
    useEffect(() => {
        if (!isOpen) return;
        void refreshUpdateState().then(s => {
            if (s.phase === 'idle' || s.phase === 'failed') return manualCheckForUpdates();
        }).catch(() => {});
    }, [isOpen]);
    return isOpen ? <UpdateDialog onClose={onClose}/> : null;
}
