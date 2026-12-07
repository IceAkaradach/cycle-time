import tempfile
import unittest
import zipfile
import io
import xml.etree.ElementTree as ET

from api.export_template_excel import generate_excel_from_template
from app_server import run_motion_tracking


class ExportTests(unittest.TestCase):
    @staticmethod
    def _cell_text(workbook_bytes, sheet_name, cell_ref):
        with zipfile.ZipFile(io.BytesIO(workbook_bytes)) as archive:
            root = ET.fromstring(archive.read(sheet_name))
        ns = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        cell = root.find(f".//x:c[@r='{cell_ref}']", ns)
        if cell is None:
            return None
        inline_text = cell.find("x:is/x:t", ns)
        return inline_text.text if inline_text is not None else cell.findtext("x:v", namespaces=ns)

    def test_generated_workbook_is_valid_zip(self):
        payload = {
            "date": "2026-11-23",
            "process": "Test",
            "employee": "Operator",
            "steps": [
                {"name": "A", "runs": [10.0, 12.0]},
                {"name": "B", "runs": [20.0, 22.0]},
            ],
        }
        output = generate_excel_from_template(payload)
        with tempfile.NamedTemporaryFile(suffix=".xlsx") as workbook:
            workbook.write(output)
            workbook.flush()
            with zipfile.ZipFile(workbook.name) as archive:
                self.assertIsNone(archive.testzip())
                self.assertIn("xl/worksheets/sheet1.xml", archive.namelist())

    def test_rejects_more_steps_than_template_supports(self):
        payload = {"steps": [{"name": str(i), "runs": [1]} for i in range(18)]}
        with self.assertRaisesRegex(ValueError, "17"):
            generate_excel_from_template(payload)

    def test_report_author_is_separate_from_operator(self):
        output = generate_excel_from_template({
            "employee": "Operator One",
            "reportedBy": "Report Owner",
            "preparedBy": "Report Owner",
            "steps": [{"name": "A", "runs": [10.0]}],
        })
        self.assertEqual(self._cell_text(output, "xl/worksheets/sheet1.xml", "M2"), "Report Owner")
        self.assertEqual(self._cell_text(output, "xl/worksheets/sheet4.xml", "P2"), "Operator One")
        self.assertEqual(self._cell_text(output, "xl/worksheets/sheet4.xml", "Y2"), "Report Owner")
        self.assertEqual(self._cell_text(output, "xl/worksheets/sheet2.xml", "BU58"), "Report Owner")

    def test_report_metadata_is_written_to_requested_cells(self):
        output = generate_excel_from_template({
            "process": "Assembly Line A",
            "model": "MODEL-X",
            "partName": "Front Panel",
            "workerSequence": "2/6",
            "steps": [{"name": "A", "runs": [10.0]}],
        })
        expected = {
            ("xl/worksheets/sheet1.xml", "B2"): "Assembly Line A",
            ("xl/worksheets/sheet1.xml", "B3"): "MODEL-X",
            ("xl/worksheets/sheet2.xml", "D2"): "Assembly Line A",
            ("xl/worksheets/sheet2.xml", "E1"): "MODEL-X",
            ("xl/worksheets/sheet2.xml", "D3"): "Front Panel",
            ("xl/worksheets/sheet2.xml", "F2"): "2/6",
            ("xl/worksheets/sheet4.xml", "J2"): "Assembly Line A",
            ("xl/worksheets/sheet4.xml", "H2"): "MODEL-X",
        }
        for (sheet, cell), value in expected.items():
            with self.subTest(sheet=sheet, cell=cell):
                self.assertEqual(self._cell_text(output, sheet, cell), value)

        with zipfile.ZipFile(io.BytesIO(output)) as archive:
            styles = ET.fromstring(archive.read("xl/styles.xml"))
        ns = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        cell_xfs = styles.find("x:cellXfs", ns)
        self.assertEqual(cell_xfs[310].attrib.get("borderId"), "12")

    def test_blank_model_clears_template_default(self):
        output = generate_excel_from_template({
            "model": "",
            "steps": [{"name": "A", "runs": [1.0]}],
        })
        self.assertIn(self._cell_text(output, "xl/worksheets/sheet1.xml", "B3"), (None, ""))
        self.assertIn(self._cell_text(output, "xl/worksheets/sheet2.xml", "E1"), (None, ""))
        self.assertIn(self._cell_text(output, "xl/worksheets/sheet4.xml", "H2"), (None, ""))

    def test_best_round_ignores_incomplete_rounds(self):
        payload = {
            "swctPlotMode": "best_round",
            "steps": [
                {"name": "A", "runs": [10.0, 1.0]},
                {"name": "B", "runs": [20.0, None]},
            ],
        }
        output = generate_excel_from_template(payload)
        with zipfile.ZipFile(io.BytesIO(output)) as archive:
            root = ET.fromstring(archive.read("xl/worksheets/sheet2.xml"))
        ns = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        values = {
            cell.attrib["r"]: cell.findtext("x:v", namespaces=ns)
            for cell in root.findall(".//x:c", ns)
            if cell.attrib.get("r") in {"G7", "G9"}
        }
        self.assertEqual(values, {"G7": "10.00", "G9": "20.00"})


class MotionTrackingTests(unittest.TestCase):
    def test_unreadable_video_has_clear_error(self):
        with tempfile.NamedTemporaryFile(suffix=".mp4") as video:
            video.write(b"not a video")
            video.flush()
            with self.assertRaisesRegex(ValueError, "ไม่สามารถเปิดวิดีโอ"):
                run_motion_tracking(video.name, [])


if __name__ == "__main__":
    unittest.main()
