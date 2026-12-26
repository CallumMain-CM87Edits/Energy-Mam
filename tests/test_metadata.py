import sys, tempfile, csv, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from enrich_metadata import row_metadata, FIELDS
from import_metadata import read_rows
class TestMetadata(unittest.TestCase):
    def raw(self,path,filename):
        from urllib.parse import quote
        return {"Type":"file","Full Path":path,"Link":"lucid://av.dc-thomson/file/88:1/"+quote(filename)}
    def test_company_inference_not_appearance(self):
        f="PCAM2010.MOV";p="/Energy/EFWD/Mega Moment/Deep Manufacturing/External/Day 1/"+f
        r=row_metadata(self.raw(p,f),{"EFWD/Mega Moment/Deep Manufacturing":{"companies":["DEEP Manufacturing"],"project":"DEEP Manufacturing","project_people":["Example Person"]}})
        self.assertEqual(r["companies"],"DEEP Manufacturing")
        self.assertEqual(r["people_filmed"],"")
        self.assertEqual(r["project_people"],"Example Person")
        self.assertEqual(r["display_name"],"DEEP Manufacturing – External – Day 1 – PCAM2010")
        self.assertEqual(r["asset_key"],"av.dc-thomson/88:1")
    def test_named_track_and_dji(self):
        f="riverside_julien_perez_raw-synced-video-cfr_energy_voice out lo_1011.mp4"
        r=row_metadata(self.raw("/Energy/Energy Voice/EVOL/"+f,f),{})
        self.assertEqual(r["candidate_people"],"Julien Perez")
        self.assertEqual(r["people_filmed"],"")
        f="DJI_20260702111941_0057_D.MP4"
        r=row_metadata(self.raw("/Energy/EFWD/EFWD Events/BDO/Proxies/"+f,f),{})
        self.assertEqual(r["recording_date"],"2026-07-02")
        self.assertEqual(r["production_stage"],"Proxy")
        self.assertNotEqual(r["content_type"],"Drone")
    def test_csv_verified_requirement(self):
        f="PCAM2010.MOV"
        r=row_metadata(self.raw("/Energy/EFWD/Mega Moment/Deep Manufacturing/"+f,f),{})
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"r.csv"
            def write():
                with p.open("w",encoding="utf-8-sig",newline="") as fh:
                    w=csv.DictWriter(fh,fieldnames=FIELDS);w.writeheader();w.writerow(r)
            r["people_filmed"]="Example Person";write()
            with self.assertRaises(ValueError):read_rows(p)
            r["review_status"]="verified";write()
            self.assertEqual(read_rows(p)[0]["people_filmed"],"Example Person")
if __name__=="__main__":unittest.main()
