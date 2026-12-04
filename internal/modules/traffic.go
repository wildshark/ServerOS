package modules

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"

	"zuno/internal/sshcore"
	"zuno/internal/traffic"
)

// VPSTrafficSummary captures remote Linux network interface bandwidth and recent Nginx/Apache HTTP access entries.
type VPSTrafficSummary struct {
	Interface   string          `json:"interface"`
	RxBytes     int64           `json:"rxBytes"`
	TxBytes     int64           `json:"txBytes"`
	ActiveConns int             `json:"activeConns"`
	Entries     []traffic.Entry `json:"entries"`
}

var nginxCombinedRe = regexp.MustCompile(`^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([A-Z]+)\s+([^\s"]+)\s+([^"]+)"\s+(\d{3})\s+(\d+)\s+"[^"]*"\s+"([^"]*)"(?:\s+([0-9.]+))?`)

// GetVPSTraffic collects interface RX/TX bytes, active HTTP/HTTPS sockets, and recent access log lines over SSH.
func GetVPSTraffic(ctx context.Context, s sshcore.Session) (VPSTrafficSummary, error) {
	cmd := `ZUNO_VPS_TRAFFIC=1; awk 'NR>2 && $1 !~ /^lo:/ {gsub(/:/,"",$1); printf "IFACE=%s\nRX=%s\nTX=%s\n", $1, $2, $10; exit}' /proc/net/dev 2>/dev/null; echo "CONNS=$(ss -tn state established 2>/dev/null | tail -n +2 | wc -l)"; echo "===ACCESS==="; tail -n 25 /var/log/nginx/access.log /var/log/apache2/access.log 2>/dev/null | grep -v '^==> '`
	if s.IsDemo() {
		cmd = "ZUNO_VPS_TRAFFIC"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return VPSTrafficSummary{}, err
	}

	var sum VPSTrafficSummary
	inAccess := false
	hostIP := s.Profile().Host

	for _, raw := range strings.Split(res.Stdout, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		if line == "===ACCESS===" {
			inAccess = true
			continue
		}
		if !inAccess {
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			switch k {
			case "IFACE":
				sum.Interface = v
			case "RX":
				sum.RxBytes, _ = strconv.ParseInt(strings.TrimSpace(v), 10, 64)
			case "TX":
				sum.TxBytes, _ = strconv.ParseInt(strings.TrimSpace(v), 10, 64)
			case "CONNS":
				sum.ActiveConns, _ = strconv.Atoi(strings.TrimSpace(v))
			}
			continue
		}

		if m := nginxCombinedRe.FindStringSubmatch(line); len(m) >= 9 {
			status, _ := strconv.Atoi(m[6])
			bytesOut, _ := strconv.ParseInt(m[7], 10, 64)
			durMs := int64(12)
			if len(m) >= 10 && m[9] != "" {
				if sec, err := strconv.ParseFloat(m[9], 64); err == nil {
					durMs = int64(sec * 1000)
				}
			}
			ts := time.Now().UTC().Format(time.RFC3339)
			if parsedTS, err := time.Parse("02/Jan/2006:15:04:05 -0700", m[2]); err == nil {
				ts = parsedTS.UTC().Format(time.RFC3339)
			}
			sum.Entries = append(sum.Entries, traffic.Entry{
				Timestamp:  ts,
				Direction:  "vps",
				Method:     m[3],
				URL:        m[4],
				Protocol:   m[5],
				SourceIP:   m[1],
				DestIP:     hostIP,
				StatusCode: status,
				DurationMs: durMs,
				BytesIn:    int64(len(m[4]) + 180),
				BytesOut:   bytesOut,
				UserAgent:  m[8],
			})
		}
	}
	return sum, nil
}
