package connie

import (
	"testing"

	"github.com/rubicahq/pikko/services/api/internal/catalog"
	"github.com/rubicahq/pikko/services/api/internal/commerce"
)

func TestOrderProductAndVariantResolution(t *testing.T) {
	products := []catalog.Product{{Name: "ASICS GEL-KAYANO 14 White"}, {Name: "ASICS GEL-1130 Cream"}}
	if p, tied := bestOrderProduct(products, "sepatu asics size 42"); p != nil || !tied {
		t.Fatal("ambiguous ASICS request should ask for a model")
	}
	if p, tied := bestOrderProduct(products, "ASICS GEL-KAYANO 14"); tied || p == nil || p.Name != products[0].Name {
		t.Fatal("explicit model should resolve")
	}
	variants := []catalog.Variant{{OptionKey: "Ukuran (cm)=26.5", Availability: "available"}, {OptionKey: "Ukuran (cm)=28", Availability: "available"}}
	if v := matchOrderVariant(variants, []ChatMessage{{Role: "user", Content: "size 42"}}); v != nil {
		t.Fatal("EU 42 must not silently map to a cm variant")
	}
	if v := matchOrderVariant(variants, []ChatMessage{{Role: "user", Content: "size 42"}, {Role: "user", Content: "28 cm"}}); v == nil || v.OptionKey != "Ukuran (cm)=28" {
		t.Fatal("catalog size should resolve on followup")
	}
}

func TestOrderFulfillmentResolution(t *testing.T) {
	settings := &commerce.FulfillmentSettings{PickupEnabled: true, ShippingEnabled: true}
	if got := matchOrderFulfillment([]ChatMessage{{Role: "user", Content: "ambil di toko"}}, settings); got != "pickup" {
		t.Fatalf("got %q", got)
	}
	if got := matchOrderFulfillment([]ChatMessage{{Role: "user", Content: "kirim ke alamat"}}, settings); got != "shipping" {
		t.Fatalf("got %q", got)
	}
}
