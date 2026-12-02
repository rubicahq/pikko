package connie

import "testing"

func TestConversationTitle(t *testing.T) {
	got := conversationTitle("  Cek   pembayaran DOKU\norder PK-20261202-0002  ")
	if got != "Cek pembayaran DOKU order PK-20261202-0002" {
		t.Fatalf("unexpected title: %q", got)
	}
	long := conversationTitle("Ini pertanyaan panjang sekali untuk mencoba batas judul percakapan Connie yang harus tetap mudah dibaca")
	if len([]rune(long)) > 73 {
		t.Fatalf("title was not truncated: %q", long)
	}
}
