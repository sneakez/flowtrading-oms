using System.Globalization;
using System.IO.Compression;
using System.Xml.Linq;

namespace NexusOms;

// Minimal OOXML export: typed numbers and inline text, no formulas or external spreadsheet dependency.
public static class Xlsx
{
    public static byte[] Create(List<IEnumerable<object?>> rows, Dictionary<string, string> metadata)
    {
        using var buffer = new MemoryStream();
        using (var zip = new ZipArchive(buffer, ZipArchiveMode.Create, true))
        {
            const string main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
            const string rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
            const string packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
            const string types = "http://schemas.openxmlformats.org/package/2006/content-types";
            void Put(string name, XDocument doc) { using var stream = zip.CreateEntry(name).Open(); doc.Save(stream); }
            Put("[Content_Types].xml", new(new XElement(XName.Get("Types", types),
                new XElement(XName.Get("Default", types), new XAttribute("Extension", "rels"), new XAttribute("ContentType", "application/vnd.openxmlformats-package.relationships+xml")),
                new XElement(XName.Get("Default", types), new XAttribute("Extension", "xml"), new XAttribute("ContentType", "application/xml")),
                new XElement(XName.Get("Override", types), new XAttribute("PartName", "/xl/workbook.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml")),
                Enumerable.Range(1, 2).Select(i => new XElement(XName.Get("Override", types), new XAttribute("PartName", $"/xl/worksheets/sheet{i}.xml"), new XAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"))))));
            Put("_rels/.rels", new(new XElement(XName.Get("Relationships", packageRel), new XElement(XName.Get("Relationship", packageRel), new XAttribute("Id", "rId1"), new XAttribute("Type", rel + "/officeDocument"), new XAttribute("Target", "xl/workbook.xml")))));
            Put("xl/workbook.xml", new(new XElement(XName.Get("workbook", main), new XAttribute(XNamespace.Xmlns + "r", rel),
                new XElement(XName.Get("sheets", main), new[] { "Orders", "Metadata" }.Select((name, i) => new XElement(XName.Get("sheet", main), new XAttribute("name", name), new XAttribute("sheetId", i + 1), new XAttribute(XName.Get("id", rel), "rId" + (i + 1))))))));
            Put("xl/_rels/workbook.xml.rels", new(new XElement(XName.Get("Relationships", packageRel), Enumerable.Range(1, 2).Select(i => new XElement(XName.Get("Relationship", packageRel), new XAttribute("Id", "rId" + i), new XAttribute("Type", rel + "/worksheet"), new XAttribute("Target", $"worksheets/sheet{i}.xml"))))));
            void Sheet(string path, IEnumerable<IEnumerable<object?>> data)
            {
                Put(path, new(new XElement(XName.Get("worksheet", main), new XElement(XName.Get("sheetData", main), data.Select((row, i) => new XElement(XName.Get("row", main), new XAttribute("r", i + 1), row.Select(value =>
                {
                    bool numeric = value is decimal or long or int;
                    string text = Convert.ToString(value, CultureInfo.InvariantCulture) ?? "";
                    return numeric ? new XElement(XName.Get("c", main), new XElement(XName.Get("v", main), text)) :
                        new XElement(XName.Get("c", main), new XAttribute("t", "inlineStr"), new XElement(XName.Get("is", main), new XElement(XName.Get("t", main), new XAttribute(XNamespace.Xml + "space", "preserve"), text)));
                })))))));
            }
            Sheet("xl/worksheets/sheet1.xml", rows);
            Sheet("xl/worksheets/sheet2.xml", metadata.Select(k => new object[] { k.Key, k.Value }));
        }
        return buffer.ToArray();
    }
}
