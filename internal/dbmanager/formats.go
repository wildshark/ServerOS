package dbmanager

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ParseImportRows parses tabular records from CSV, JSON, XML, or Excel (.xlsx) bytes.
func ParseImportRows(format string, data []byte) ([]map[string]any, error) {
	switch strings.ToLower(strings.TrimSpace(format)) {
	case "csv":
		return parseCSV(data)
	case "json":
		return parseJSON(data)
	case "xml":
		return parseXML(data)
	case "xlsx", "excel":
		return parseXLSX(data)
	default:
		return nil, fmt.Errorf("unsupported tabular import format: %s", format)
	}
}

func parseCSV(data []byte) ([]map[string]any, error) {
	r := csv.NewReader(bytes.NewReader(data))
	records, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("parse CSV: %w", err)
	}
	if len(records) < 2 {
		return nil, nil
	}
	headers := records[0]
	out := make([]map[string]any, 0, len(records)-1)
	for _, rec := range records[1:] {
		row := make(map[string]any, len(headers))
		for i, h := range headers {
			col := strings.TrimSpace(h)
			if col == "" {
				continue
			}
			val := ""
			if i < len(rec) {
				val = rec[i]
			}
			row[col] = coerceScalar(val)
		}
		out = append(out, row)
	}
	return out, nil
}

func parseJSON(data []byte) ([]map[string]any, error) {
	var rows []map[string]any
	if err := json.Unmarshal(data, &rows); err != nil {
		var wrapped struct {
			Rows []map[string]any `json:"rows"`
			Data []map[string]any `json:"data"`
		}
		if err2 := json.Unmarshal(data, &wrapped); err2 == nil {
			if len(wrapped.Rows) > 0 {
				return wrapped.Rows, nil
			}
			return wrapped.Data, nil
		}
		return nil, fmt.Errorf("parse JSON array of objects: %w", err)
	}
	return rows, nil
}

func parseXML(data []byte) ([]map[string]any, error) {
	dec := xml.NewDecoder(bytes.NewReader(data))
	var out []map[string]any
	var curRow map[string]any
	var curField string
	var charBuf strings.Builder
	depth := 0

	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("parse XML: %w", err)
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			if depth == 2 {
				curRow = make(map[string]any)
				for _, attr := range t.Attr {
					curRow[attr.Name.Local] = coerceScalar(attr.Value)
				}
			} else if depth == 3 && curRow != nil {
				curField = t.Name.Local
				charBuf.Reset()
			}
		case xml.CharData:
			if depth == 3 && curField != "" {
				charBuf.Write(t)
			}
		case xml.EndElement:
			if depth == 3 && curField != "" && curRow != nil {
				curRow[curField] = coerceScalar(strings.TrimSpace(charBuf.String()))
				curField = ""
			} else if depth == 2 && curRow != nil {
				if len(curRow) > 0 {
					out = append(out, curRow)
				}
				curRow = nil
			}
			depth--
		}
	}
	return out, nil
}

func parseXLSX(data []byte) ([]map[string]any, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("open xlsx zip: %w", err)
	}

	var sharedStrings []string
	var sheetBytes []byte

	for _, f := range zr.File {
		if f.Name == "xl/sharedStrings.xml" {
			rc, err := f.Open()
			if err == nil {
				raw, _ := io.ReadAll(io.LimitReader(rc, 8<<20))
				_ = rc.Close()
				var sst struct {
					SI []struct {
						T string `xml:"t"`
					} `xml:"si"`
				}
				if xml.Unmarshal(raw, &sst) == nil {
					for _, item := range sst.SI {
						sharedStrings = append(sharedStrings, item.T)
					}
				}
			}
		} else if strings.HasPrefix(f.Name, "xl/worksheets/sheet") && strings.HasSuffix(f.Name, ".xml") && sheetBytes == nil {
			rc, err := f.Open()
			if err == nil {
				sheetBytes, _ = io.ReadAll(io.LimitReader(rc, 16<<20))
				_ = rc.Close()
			}
		}
	}

	if len(sheetBytes) == 0 {
		return nil, errors.New("xlsx contains no worksheet")
	}

	var ws struct {
		Rows []struct {
			Cells []struct {
				Type string `xml:"t,attr"`
				Val  string `xml:"v"`
				IS   struct {
					T string `xml:"t"`
				} `xml:"is"`
			} `xml:"c"`
		} `xml:"sheetData>row"`
	}
	if err := xml.Unmarshal(sheetBytes, &ws); err != nil {
		return nil, fmt.Errorf("parse xlsx worksheet: %w", err)
	}
	if len(ws.Rows) < 2 {
		return nil, nil
	}

	readCell := func(t, v, inline string) string {
		switch t {
		case "s":
			idx, err := strconv.Atoi(strings.TrimSpace(v))
			if err == nil && idx >= 0 && idx < len(sharedStrings) {
				return sharedStrings[idx]
			}
			return v
		case "inlineStr":
			return inline
		default:
			return v
		}
	}

	headers := make([]string, len(ws.Rows[0].Cells))
	for i, c := range ws.Rows[0].Cells {
		headers[i] = strings.TrimSpace(readCell(c.Type, c.Val, c.IS.T))
	}

	out := make([]map[string]any, 0, len(ws.Rows)-1)
	for _, r := range ws.Rows[1:] {
		row := make(map[string]any, len(headers))
		for i, h := range headers {
			if h == "" {
				continue
			}
			val := ""
			if i < len(r.Cells) {
				c := r.Cells[i]
				val = readCell(c.Type, c.Val, c.IS.T)
			}
			row[h] = coerceScalar(val)
		}
		out = append(out, row)
	}
	return out, nil
}

func coerceScalar(s string) any {
	if i, err := strconv.ParseInt(s, 10, 64); err == nil {
		return i
	}
	if f, err := strconv.ParseFloat(s, 64); err == nil && strings.Contains(s, ".") {
		return f
	}
	return s
}

// ExportTableData serializes table rows into SQL, CSV, JSON, XML, Excel (.xlsx), or PDF report bytes.
func ExportTableData(format, dbName, table string, columns []string, rows []map[string]any) ([]byte, string, string, error) {
	if len(columns) == 0 && len(rows) > 0 {
		for k := range rows[0] {
			columns = append(columns, k)
		}
		sort.Strings(columns)
	}

	switch strings.ToLower(strings.TrimSpace(format)) {
	case "csv":
		var buf bytes.Buffer
		w := csv.NewWriter(&buf)
		_ = w.Write(columns)
		for _, r := range rows {
			rec := make([]string, len(columns))
			for i, c := range columns {
				rec[i] = formatVal(r[c])
			}
			_ = w.Write(rec)
		}
		w.Flush()
		return buf.Bytes(), "text/csv; charset=utf-8", table + ".csv", nil

	case "json":
		b, err := json.MarshalIndent(rows, "", "  ")
		return b, "application/json; charset=utf-8", table + ".json", err

	case "sql":
		var b strings.Builder
		fmt.Fprintf(&b, "-- Zuno Database Manager SQL Export\n-- Database: %s | Table: %s | Exported: %s\n\n", dbName, table, time.Now().UTC().Format(time.RFC3339))
		for _, r := range rows {
			vals := make([]string, len(columns))
			for i, c := range columns {
				vals[i] = sqlLiteral(r[c])
			}
			fmt.Fprintf(&b, "INSERT INTO %s (%s) VALUES (%s);\n", quoteIdent(table), strings.Join(columns, ", "), strings.Join(vals, ", "))
		}
		return []byte(b.String()), "application/sql; charset=utf-8", table + ".sql", nil

	case "xml":
		var b strings.Builder
		b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n<rows>\n")
		for _, r := range rows {
			b.WriteString("  <row>\n")
			for _, c := range columns {
				tag := sanitizeXMLTag(c)
				fmt.Fprintf(&b, "    <%s>%s</%s>\n", tag, escapeXML(formatVal(r[c])), tag)
			}
			b.WriteString("  </row>\n")
		}
		b.WriteString("</rows>\n")
		return []byte(b.String()), "application/xml; charset=utf-8", table + ".xml", nil

	case "xlsx", "excel":
		b, err := buildXLSX(table, columns, rows)
		return b, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", table + ".xlsx", err

	case "pdf":
		b := buildPDFReport(dbName, table, columns, rows)
		return b, "application/pdf", table + "-report.pdf", nil

	default:
		return nil, "", "", fmt.Errorf("unsupported export format: %s", format)
	}
}

func buildXLSX(sheetName string, columns []string, rows []map[string]any) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	files := map[string]string{
		"[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
		"_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
		"xl/workbook.xml": fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="%s" sheetId="1" r:id="rId1"/></sheets>
</workbook>`, escapeXML(truncateIdent(sheetName, 31))),
		"xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
	}

	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write([]byte(content)); err != nil {
			return nil, err
		}
	}

	var sb strings.Builder
	sb.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	sb.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` + "\n")

	writeRow := func(rowNum int, vals []string) {
		fmt.Fprintf(&sb, `<row r="%d">`, rowNum)
		for _, v := range vals {
			fmt.Fprintf(&sb, `<c t="inlineStr"><is><t>%s</t></is></c>`, escapeXML(v))
		}
		sb.WriteString("</row>\n")
	}

	writeRow(1, columns)
	for idx, r := range rows {
		vals := make([]string, len(columns))
		for i, c := range columns {
			vals[i] = formatVal(r[c])
		}
		writeRow(idx+2, vals)
	}
	sb.WriteString("</sheetData></worksheet>")

	sw, err := zw.Create("xl/worksheets/sheet1.xml")
	if err != nil {
		return nil, err
	}
	if _, err := sw.Write([]byte(sb.String())); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func buildPDFReport(dbName, table string, columns []string, rows []map[string]any) []byte {
	var stream strings.Builder
	stream.WriteString("BT\n/F1 13 Tf\n36 756 Td\n")
	fmt.Fprintf(&stream, "(Zuno Database Manager Report - %s.%s) Tj\n", escapePDF(dbName), escapePDF(table))
	stream.WriteString("/F1 8 Tf\n0 -16 Td\n")
	fmt.Fprintf(&stream, "(Generated: %s | Total Rows: %d) Tj\n", time.Now().UTC().Format(time.RFC3339), len(rows))
	stream.WriteString("0 -18 Td\n")

	headerLine := strings.Join(columns, " | ")
	fmt.Fprintf(&stream, "(%s) Tj\n", escapePDF(truncateIdent(headerLine, 105)))
	stream.WriteString("0 -12 Td\n(" + strings.Repeat("-", 95) + ") Tj\n")

	maxLines := min(48, len(rows))
	for i := 0; i < maxLines; i++ {
		parts := make([]string, len(columns))
		for cIdx, col := range columns {
			parts[cIdx] = truncateIdent(formatVal(rows[i][col]), 24)
		}
		stream.WriteString("0 -12 Td\n")
		fmt.Fprintf(&stream, "(%s) Tj\n", escapePDF(truncateIdent(strings.Join(parts, " | "), 105)))
	}
	stream.WriteString("ET\n")

	content := stream.String()
	var pdf bytes.Buffer
	pdf.WriteString("%PDF-1.4\n")
	offsets := make([]int, 6)

	offsets[1] = pdf.Len()
	pdf.WriteString("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
	offsets[2] = pdf.Len()
	pdf.WriteString("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n")
	offsets[3] = pdf.Len()
	pdf.WriteString("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n")
	offsets[4] = pdf.Len()
	pdf.WriteString("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n")
	offsets[5] = pdf.Len()
	fmt.Fprintf(&pdf, "5 0 obj\n<< /Length %d >>\nstream\n%sendstream\nendobj\n", len(content), content)

	xrefPos := pdf.Len()
	pdf.WriteString("xref\n0 6\n0000000000 65535 f \n")
	for i := 1; i <= 5; i++ {
		fmt.Fprintf(&pdf, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&pdf, "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", xrefPos)
	return pdf.Bytes()
}

func formatVal(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprintf("%v", v)
}

func sqlLiteral(v any) string {
	if v == nil {
		return "NULL"
	}
	switch t := v.(type) {
	case int, int64, float64, bool:
		return fmt.Sprintf("%v", t)
	default:
		s := fmt.Sprintf("%v", t)
		return "'" + strings.ReplaceAll(s, "'", "''") + "'"
	}
}

func quoteIdent(id string) string {
	clean := strings.ReplaceAll(id, `"`, "")
	return `"` + clean + `"`
}

func sanitizeXMLTag(s string) string {
	var b strings.Builder
	for i, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r == '_' || (i > 0 && r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	if b.Len() == 0 {
		return "field"
	}
	return b.String()
}

func escapeXML(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func escapePDF(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `(`, `\(`, `)`, `\)`, "\r", " ", "\n", " ")
	return r.Replace(s)
}

func truncateIdent(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen]
}
