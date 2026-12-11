#!/usr/bin/env python3
"""Send selected office materials and their metadata over GTC VPN SSH."""
import argparse
import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

SOURCE = Path('/var/lib/travelgtc/content-review/pilot-20260922/owner-uploads')
REMOTE = 'gtc-agent-01-admin'
DEST = '/home/gtcops/travelgtc-work/GTC-AI-CONTENT-CATALOG-001/office-krasnodar-20261211/source/materials'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')

def ssh(command, data=None):
    subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', REMOTE, command], input=data, check=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ids', nargs='+', help='Upload UUIDs selected in protected CRM')
    args = parser.parse_args()
    records = []
    for upload_id in args.ids:
        if not UUID.fullmatch(upload_id):
            parser.error('Invalid upload ID')
        entry_path = SOURCE / (upload_id + '.json')
        if entry_path.is_symlink():
            parser.error('Symlink metadata is not accepted')
        entry = json.loads(entry_path.read_text())
        if not entry.get('ready') or entry.get('groupId') != 'office-krasnodar-256':
            parser.error(f'{upload_id} is not a ready office-group file')
        extension = entry.get('extension') or 'mp4'
        if not re.fullmatch(r'[a-z0-9]{2,5}', extension):
            parser.error('Invalid extension')
        source = SOURCE / (upload_id + '.mp4')
        if source.is_symlink() or not source.is_file() or source.stat().st_size != entry['size']:
            parser.error(f'{upload_id} source mismatch')
        with source.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        if digest != entry.get('sha256'):
            parser.error(f'{upload_id} SHA-256 mismatch')
        records.append((source, {'upload_id': upload_id, 'stored_name': upload_id + '.' + extension,
                                 'original_name': entry.get('originalName', ''), 'title': entry['title'],
                                 'room': entry.get('room', ''), 'comment': entry.get('comment', ''),
                                 'size': entry['size'], 'sha256': digest, 'project_id': '0040',
                                 'group_id': entry['groupId']}))
    ssh(f'umask 077; mkdir -p {DEST}; chmod 700 {DEST}')
    for source, record in records:
        target = DEST + '/' + record['stored_name']
        with source.open('rb') as stream:
            subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', REMOTE,
                            f'umask 077; cat > {target}.tmp && chmod 600 {target}.tmp && mv {target}.tmp {target}'],
                           stdin=stream, check=True)
        remote_hash = subprocess.check_output(['ssh', '-o', 'BatchMode=yes', REMOTE, 'sha256sum ' + target], text=True).split()[0]
        if remote_hash != record['sha256']:
            raise RuntimeError(f'Remote hash mismatch: {record["upload_id"]}')
    manifest = {'task_id': 'GTC-AI-CONTENT-CATALOG-001', 'project_id': '0040',
                'group_id': 'office-krasnodar-256', 'transferred_at': datetime.now(timezone.utc).isoformat(),
                'files': [record for _, record in records], 'paid_generation_started': False}
    target = DEST + '/manifest-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '.json'
    ssh(f'umask 077; cat > {target}.tmp && chmod 600 {target}.tmp && mv {target}.tmp {target}',
        json.dumps(manifest, ensure_ascii=False, indent=2).encode() + b'\n')
    print(f'Transferred {len(records)} verified files and manifest to {REMOTE}:{target}')

if __name__ == '__main__':
    main()
