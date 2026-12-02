package connie

import (
	"context"
	"testing"

	"github.com/rubicahq/pikko/services/api/internal/rbac"
)

func TestSimulatorToolAllowlistBlocksWrites(t *testing.T) {
	svc := &Service{}
	cc := CallContext{Role: rbac.RoleOwner, AllowedTools: map[string]bool{
		"list_orders": true,
	}}
	tools := svc.ListToolsForContext(cc)
	if len(tools) != 1 || tools[0].Name != "list_orders" {
		t.Fatalf("unexpected simulator tools: %#v", tools)
	}
	result := svc.Call(context.Background(), cc, CallRequest{Name: "create_doku_checkout_order"})
	if result.OK || result.Code != "forbidden" {
		t.Fatalf("write tool should be blocked before execution: %#v", result)
	}
}
