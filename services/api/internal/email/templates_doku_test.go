package email

import (
	"strings"
	"testing"
)

func TestDOKUCheckoutInvoiceContent(t *testing.T) {
	_, htmlBody, plain := DOKUCheckoutInvoiceContent("JastiKicks", "PK-001", "DOKU-001", "Rp1.000", "https://pay.example/checkout", "https://store.example/order")
	for _, body := range []string{htmlBody, plain} {
		for _, want := range []string{"PK-001", "DOKU-001", "https://pay.example/checkout", "https://store.example/order"} {
			if !strings.Contains(body, want) {
				t.Fatalf("missing %q", want)
			}
		}
	}
}
