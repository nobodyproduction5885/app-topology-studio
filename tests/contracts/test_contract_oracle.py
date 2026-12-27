"""Independent M0 schema/fixture checks. Not Topology runtime, CLI, or GUI acceptance.

Requires the separately provisioned jsonschema library. Resolves only the four
explicit bundled trusted schemas; no network schema retrieval is provided.
"""
from __future__ import annotations
import copy
import hashlib
import json
from pathlib import Path
import unittest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = {p.stem.split('.')[0]: json.loads(p.read_text(encoding='utf-8'))
           for p in sorted((ROOT / 'contracts').glob('*.schema.json'))}
REGISTRY = Registry().with_resources((schema['$id'], Resource.from_contents(schema))
                                     for schema in SCHEMAS.values())
CASES = json.loads((ROOT / 'tests/contracts/cases.json').read_text(encoding='utf-8'))['cases']

def read(name: str):
    return json.loads((ROOT / name).read_text(encoding='utf-8'))

def fixture_digest(value: dict) -> str:
    """Independent draft test-vector derivation; never shipped as product hashing."""
    value = copy.deepcopy(value)
    value.pop('views')
    value['workspace'].pop('revision')
    for records in value['model'].values():
        records.sort(key=lambda row: row['id'])
    value['sources'].sort(key=lambda row: row['id'])
    value['scenarios'].sort(key=lambda row: row['id'])
    encoded = json.dumps(value, sort_keys=True, ensure_ascii=False, indent=2,
                         separators=(',', ': ')) + '\n'
    return hashlib.sha256(encoded.encode('utf-8')).hexdigest()

class ContractShapeTests(unittest.TestCase):
    """Generated named cases retain their individual expected result."""

for name, schema in SCHEMAS.items():
    def check_schema(self, s=schema):
        Draft202012Validator.check_schema(s)
    setattr(ContractShapeTests, 'test_schema_' + name, check_schema)

for case in CASES:
    def check_case(self, c=case):
        errors = list(Draft202012Validator(SCHEMAS[c['schema']], registry=REGISTRY)
                      .iter_errors(read(c['file'])))
        expected_valid = c['expected'] == 'ACCEPT'
        self.assertEqual(not errors, expected_valid,
                         '\n'.join(str(e)[:500] for e in errors))
    setattr(ContractShapeTests, 'test_case_' + case['id'].replace('-', '_'), check_case)

class FixtureMeaningTests(unittest.TestCase):
    """Assertions about authored input data only, not a parallel graph engine."""
    def setUp(self):
        self.fixture = read('fixtures/asset-process.json')
        self.expectations = read('fixtures/asset-process.expectations.json')

    def test_initial_question_is_unknown_not_false(self):
        self.assertIsNone(self.fixture['model']['questions'][0]['answer'])
        self.assertEqual(self.expectations['initialCard']['unresolvedQuestions'], 1)

    def test_current_and_preferred_are_distinct(self):
        rows = self.fixture['model']['assignments']
        current = [row['providerId'] for row in rows if 'current' in row['roles']]
        preferred = [row['providerId'] for row in rows if 'preferred' in row['roles']]
        self.assertEqual(current, ['resource:blender'])
        self.assertEqual(preferred, ['resource:asset-forge'])

    def test_proposal_changes_one_question_only(self):
        proposal = read('fixtures/resolve-readiness.changes.json')
        self.assertEqual(proposal['scopeIds'], ['question:forge-ready'])
        self.assertEqual(proposal['operations'], [{'type': 'question.answer',
                         'questionId': 'question:forge-ready', 'expected': None,
                         'answer': True}])
        self.assertFalse(self.expectations['afterReadinessAnswer']['automaticCurrentSwitch'])
        self.assertFalse(self.expectations['afterReadinessAnswer']['automaticQualification'])

    def test_no_false_real_provenance_or_qualification(self):
        self.assertTrue(all(s['kind'] == 'synthetic' for s in self.fixture['sources']))
        self.assertFalse(any(a['readiness'] == 'qualified-for-scope'
                             for a in self.fixture['model']['assignments']))

    def test_declared_graph_families(self):
        rows = self.fixture['model']['relations']
        self.assertEqual(sum(r['kind'] == 'sequence' for r in rows), 3)
        self.assertEqual(sum(r['kind'] == 'rework' for r in rows), 1)
        self.assertEqual(sum(r['kind'] == 'depends-on' for r in rows), 0)

    def test_foreign_tool_is_local_and_player_is_public(self):
        items = {i['id']: i for i in self.fixture['model']['items']}
        self.assertEqual(items['resource:blender']['boundary'],
                         {'ownership': 'third-party', 'location': 'local', 'audience': 'internal'})
        self.assertEqual(items['resource:player']['boundary']['audience'], 'public')

    def test_fixture_cross_references_are_explicit(self):
        model = self.fixture['model']
        items = {i['id'] for i in model['items']}
        sources = {s['id'] for s in self.fixture['sources']}
        self.assertEqual(len(items), len(model['items']))
        for records in model.values():
            for record in records:
                self.assertTrue(set(record.get('sourceRefs', [])) <= sources)
        for edge in model['relations']:
            self.assertIn(edge['from']['itemId'], items)
            self.assertIn(edge['to']['itemId'], items)
        for row in model['assignments']:
            self.assertIn(row['workItemId'], items)
            self.assertIn(row['providerId'], items)

    def test_context_keeps_both_crossing_edges_and_stub(self):
        context = read('fixtures/asset-job.context.json')
        ids = {r['id'] for r in context['model']['relations']}
        self.assertEqual(ids, {'edge:asset-validate', 'edge:validation-rework'})
        self.assertEqual(context['references'], [{'id': 'task:validate',
                         'label': 'Validate output', 'reason': 'outside-excerpt'}])
        self.assertEqual(context['scope']['coverage'], 'excerpt')

    def test_vector_matches_proposal_baseline(self):
        digest = fixture_digest(self.fixture)
        self.assertEqual(digest, self.expectations['semanticSHA256'])
        self.assertEqual(digest, read('fixtures/resolve-readiness.changes.json')['base']['semanticSHA256'])

    def test_layout_does_not_change_vector_but_content_does(self):
        digest = fixture_digest(self.fixture)
        modified = copy.deepcopy(self.fixture)
        modified['views'][0]['positions'] = [{'itemId': 'job:asset', 'x': 10, 'y': 20, 'pinned': True}]
        self.assertEqual(digest, fixture_digest(modified))
        modified['model']['items'][0]['label'] = 'Changed work meaning'
        self.assertNotEqual(digest, fixture_digest(modified))

if __name__ == '__main__':
    unittest.main(verbosity=2)
