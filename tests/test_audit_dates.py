import json,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from import_audit_dates import collect

class AuditDateTests(unittest.TestCase):
    def test_only_creates_deduplicate_and_ignore_active(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            def event(action="FileCreate",path="/Energy/Energy Voice/X.MOV",ts=1790000000000000,version="1.0"):
                return {"schemaVersion":version,"event":{"filespace":"av.dc-thomson","filespaceUuid":"example"},"operation":{"action":action,"entryPath":path,"fileId":"1:2"},"timestamp":ts,"user":{"name":"Example"}}
            records=[event(),event(ts=1780000000000000,version="1.2"),event(ts=1785000000000000,version="1.1"),event("FileRead",ts=1770000000000000),event(path="/Other/X.mov"),event(path="/Energy/EFWD/X.prlock")]
            (root/"test.log").write_text("\n".join(map(json.dumps,records)))
            (root/"test.log.active").write_text("not parsed")
            rows,counts,num=collect([root],"av.dc-thomson")
            self.assertEqual(num,1);self.assertEqual(counts["video_creates"],3);self.assertEqual(counts["schema:1.2"],1);self.assertEqual(counts["schema:1.1"],1)
            self.assertEqual(rows,[{"asset_key":"av.dc-thomson/1:2","source_path":"/Energy/Energy Voice/X.MOV","created_us":1780000000000000}])
    def test_reject_invalid_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"bad.log";p.write_text('{"schemaVersion":"2.0"}')
            with self.assertRaisesRegex(ValueError,"Unsupported schemaVersion 2.0"):collect([p],"av.dc-thomson")
