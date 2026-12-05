// Package manifest canonicalizes, hashes and Ed25519-signs execution plans.
// The onboard agent (Iteration 3) verifies signature + monotonic seq.
package manifest

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"

	"orbitkube/internal/model"
)

type Signer struct {
	priv  ed25519.PrivateKey
	Pub   ed25519.PublicKey
	KeyID string
}

// NewDemoSigner derives a deterministic key from a fixed seed (demo only;
// production keys live in an HSM/KMS).
func NewDemoSigner() *Signer {
	seed := sha256.Sum256([]byte("orbitkube-demo-ground-control-key-v1"))
	priv := ed25519.NewKeyFromSeed(seed[:])
	pub := priv.Public().(ed25519.PublicKey)
	h := sha256.Sum256(pub)
	return &Signer{priv: priv, Pub: pub, KeyID: "ed25519:" + hex.EncodeToString(h[:4])}
}

// Hash fills per-manifest and plan hashes over canonical JSON (Go encodes
// struct fields in declaration order and map keys sorted → canonical).
func (s *Signer) Hash(p *model.Plan) {
	p.KeyID = s.KeyID
	for id, m := range p.Manifests {
		m.SHA256 = ""
		b, _ := json.Marshal(m)
		h := sha256.Sum256(b)
		m.SHA256 = hex.EncodeToString(h[:])
		p.Manifests[id] = m
	}
	b, _ := json.Marshal(struct {
		Seq       int                       `json:"seq"`
		Manifests map[string]model.Manifest `json:"manifests"`
	}{p.Seq, p.Manifests})
	h := sha256.Sum256(b)
	p.SHA256 = hex.EncodeToString(h[:])
}

// Sign signs "orbitkube-plan:<seq>:<sha256>".
func (s *Signer) Sign(p *model.Plan) {
	msg := []byte(fmt.Sprintf("orbitkube-plan:%d:%s", p.Seq, p.SHA256))
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(s.priv, msg))
	p.Signature = &sig
}

func (s *Signer) Verify(p *model.Plan) bool {
	if p.Signature == nil {
		return false
	}
	sig, err := base64.StdEncoding.DecodeString(*p.Signature)
	if err != nil {
		return false
	}
	return ed25519.Verify(s.Pub, []byte(fmt.Sprintf("orbitkube-plan:%d:%s", p.Seq, p.SHA256)), sig)
}
