import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from scan_storage import scan
class TestStorage(unittest.TestCase):
    def test_all_files_and_wne(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/"Energy";p=root/"WNE"/"WNE 2026";p.mkdir(parents=True)
            (p/"clip.mp4").write_bytes(b"abc");(p/"audio.wav").write_bytes(b"abcd")
            q=root/"Production";q.mkdir();(q/"project.prproj").write_bytes(b"12345")
            (q/"shortcut").symlink_to(p)
            s=scan(root)
            self.assertEqual(s["total_bytes"],12);self.assertEqual(s["file_count"],3)
            self.assertEqual(s["skipped_links"],1)
            g=next(g for g in s["groups"] if g["path"]=="/Energy/WNE/WNE 2026")
            self.assertEqual(g["mp4_mov_bytes"],3);self.assertEqual(g["bytes"],7)
if __name__=="__main__":unittest.main()
