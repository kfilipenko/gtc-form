import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import subprocess
import sys

spec = importlib.util.spec_from_file_location('preview_pull', Path(__file__).with_name('preview_pull.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class PreviewTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.exchange = root / 'exchange'
        self.private = root / 'private'
        (self.exchange / 'tasks').mkdir(parents=True)
        (self.exchange / 'reports').mkdir()
        self.receipt = 'r-' + 'a' * 32
        body = 'Manifest ' + 'b' * 64 + ' MP4 ' + p.digest(b'video')
        (self.exchange / 'tasks' / (p.TASK + '.json')).write_text(json.dumps({'task_sha256': 'c' * 64}))
        self.report_path = self.exchange / 'reports' / (self.receipt + '.json')
        self.report_path.write_text(json.dumps({'task_id': p.TASK, 'task_sha256': 'c' * 64,
            'status': 'READY_FOR_REVIEW', 'body': body, 'body_sha256': p.digest(body.encode())}))
        self.data = {'schema_version': 1, 'id': 'test-v1', 'task_id': p.TASK, 'project_id': '0040',
            'receipt_id': self.receipt, 'title': 'Test', 'summary': 'Summary', 'status_label': 'Review',
            'cost_note': 'No calls', 'status': 'READY_FOR_OWNER_REVIEW', 'date': '2026-09-23',
            'source_manifest_sha256': 'b' * 64, 'notes': ['Quality pending'],
            'files': [{'file': 'combined.mp4', 'kind': 'video', 'sha256': p.digest(b'video'),
                       'size': 5, 'primary': True, 'label': 'Video'}]}

    def tearDown(self):
        self.temp.cleanup()

    def publish(self, data=None, content=b'video', raw_hash=None):
        d = data or self.data
        return p.publish(d, raw_hash or p.digest(json.dumps(d).encode()), self.exchange, self.private,
                         lambda _id, _asset, dest: dest.write_bytes(content))

    def test_publication_and_idempotent_replay(self):
        first = self.publish()
        self.assertEqual(first, self.publish())
        self.assertEqual(first['status'], 'PUBLISHED_INTERNAL_REVIEW')
        self.assertEqual(len(p.read_json(self.private / 'test-results.json')['tests']), 1)
        self.assertEqual((self.private / 'test-test-v1--combined.mp4').stat().st_mode & 0o777, 0o640)

    def test_modified_bundle_requires_new_id(self):
        self.publish()
        d = copy.deepcopy(self.data); d['title'] = 'Changed'
        with self.assertRaises(ValueError): self.publish(d)

    def test_wrong_asset_hash_never_publishes(self):
        with self.assertRaises(ValueError): self.publish(content=b'wrong')
        self.assertFalse((self.private / 'test-results.json').exists())

    def test_paths_and_unsupported_content(self):
        for name in ['../x.mp4', 'x.html', 'x/combined.mp4', 'x..mp4']:
            d = copy.deepcopy(self.data); d['files'][0]['file'] = name
            with self.subTest(name=name), self.assertRaises(ValueError): self.publish(d)

    def test_scope_and_false_approval_rejected(self):
        for key, value in [('project_id', '0032'), ('task_id', 'OTHER'), ('status', 'APPROVED')]:
            d = copy.deepcopy(self.data); d[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError): self.publish(d)

    def test_report_hash_and_revision_binding(self):
        r = json.loads(self.report_path.read_text()); r['body'] = 'Altered'; self.report_path.write_text(json.dumps(r))
        with self.assertRaises(ValueError): self.publish()

    def test_symlink_destination_rejected(self):
        self.private.mkdir()
        (self.private / 'test-test-v1--combined.mp4').symlink_to(self.report_path)
        with self.assertRaises(ValueError): self.publish()

    def test_asset_absent_from_report_rejected(self):
        d = copy.deepcopy(self.data); d['files'][0]['sha256'] = p.digest(b'other')
        with self.assertRaises(ValueError): self.publish(d, content=b'other')

    def process(self, data=None, fetch=None):
        d = self.data if data is None else data
        return p.process_bundle(d, p.digest(json.dumps(d).encode()), 'test-v1',
                                self.exchange, self.private,
                                fetch or (lambda _id, _asset, dest: dest.write_bytes(b'video')))

    def test_manifest_rejection_is_visible_without_success_link(self):
        self.data['source_manifest_sha256'] = 'd' * 64
        result = self.process()
        self.assertEqual(result['error_code'], 'MANIFEST_NOT_BOUND')
        self.assertEqual(result['status'], 'REJECTED')
        self.assertFalse(result['retryable'])
        self.assertNotIn('url', result)
        self.assertFalse((self.exchange / 'previews' / 'test-v1.json').exists())
        self.assertEqual(p.read_json(self.exchange / 'preview-status' / 'test-v1.json'), result)

    def test_primary_binding_rejection_visible(self):
        self.data['files'][0]['sha256'] = p.digest(b'other')
        self.assertEqual(self.process()['error_code'], 'PRIMARY_NOT_BOUND')

    def test_report_race_recovers_and_replaces_status(self):
        report = self.report_path.read_bytes()
        self.report_path.unlink()
        pending = self.process()
        self.assertEqual(pending['status'], 'PENDING_REPORT')
        self.assertTrue(pending['retryable'])
        self.report_path.write_bytes(report)
        result = self.process()
        self.assertEqual(result['status'], 'PUBLISHED_INTERNAL_REVIEW')
        self.assertEqual(result['url'], p.PAGE + '#test-test-v1')
        self.assertEqual(self.process()['published_at'], result['published_at'])

    def test_transient_transfer_retries_without_exception_leak(self):
        def fail(*args):
            raise OSError('private-path /secret-token-123')
        result = self.process(fetch=fail)
        self.assertEqual(result['status'], 'RETRY_PENDING')
        self.assertNotIn('secret', json.dumps(result))
        self.assertNotIn('url', result)
        self.assertEqual(self.process()['status'], 'PUBLISHED_INTERNAL_REVIEW')

    def test_malformed_metadata_is_reported(self):
        result = self.process(data=[])
        self.assertEqual(result['status'], 'REJECTED')
        self.assertEqual(result['error_code'], 'BUNDLE_INVALID')
        self.data['files'] = [None]
        self.assertEqual(self.process()['status'], 'REJECTED')

    def discover(self, root):
        output = subprocess.check_output([sys.executable, '-c', p.metadata_script(root, self.exchange)], text=True)
        return [json.loads(line) for line in output.splitlines()]

    def test_rejected_bundle_does_not_starve_new_bundle_and_change_is_retried(self):
        root = Path(self.temp.name) / 'outbox'; root.mkdir()
        for name in ('a-invalid', 'b-invalid', 'c-ready'):
            folder = root / name; folder.mkdir()
            raw = json.dumps({'id': name})
            (folder / 'preview.json').write_text(raw)
            if name != 'c-ready':
                p.atomic_json(self.exchange / 'preview-status' / (name + '.json'),
                              {'status': 'REJECTED', 'preview_sha256': p.digest(raw.encode())})
        self.assertEqual([e['id'] for e in self.discover(root)], ['c-ready'])
        (root / 'a-invalid' / 'preview.json').write_text('{broken')
        candidates = self.discover(root)
        self.assertEqual([e['id'] for e in candidates], ['a-invalid', 'c-ready'])
        self.assertIsNone(candidates[0]['data'])

    def test_transient_attempts_do_not_starve_fresh_bundle(self):
        root = Path(self.temp.name) / 'outbox'; root.mkdir()
        for name in ('a-retry', 'b-retry', 'c-new'):
            folder = root / name; folder.mkdir()
            (folder / 'preview.json').write_text(json.dumps({'id': name}))
            if name != 'c-new':
                p.atomic_json(self.exchange / 'preview-status' / (name + '.json'),
                              {'status': 'RETRY_PENDING', 'checked_at': '2026-10-02T08:00:00+00:00'})
        self.assertEqual(self.discover(root)[0]['id'], 'c-new')

if __name__ == '__main__':
    unittest.main()
