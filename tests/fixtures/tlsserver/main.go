// Command tlsserver runs local TLS servers for the website check's integration test.
// It prints one line per server: "<mode> <port>". Modes: pq (Go defaults, which prefer
// X25519MLKEM768), classical (X25519 only), tls12 (TLS 1.2 only), mlkem-strict (only
// X25519MLKEM768; a classical-only client would fail).
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"fmt"
	"math/big"
	"net"
	"time"
)

func main() {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "localhost"},
		DNSNames:     []string{"localhost", "probe.test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
	}
	der, _ := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	cert := tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}

	modes := []struct {
		name string
		cfg  *tls.Config
	}{
		{"pq", &tls.Config{}},
		{"classical", &tls.Config{CurvePreferences: []tls.CurveID{tls.X25519}}},
		{"tls12", &tls.Config{MaxVersion: tls.VersionTLS12}},
		{"mlkem-strict", &tls.Config{CurvePreferences: []tls.CurveID{tls.X25519MLKEM768}}},
	}
	for _, m := range modes {
		m.cfg.Certificates = []tls.Certificate{cert}
		ln, err := tls.Listen("tcp", "127.0.0.1:0", m.cfg)
		if err != nil {
			panic(err)
		}
		fmt.Printf("%s %d\n", m.name, ln.Addr().(*net.TCPAddr).Port)
		go func() {
			for {
				c, err := ln.Accept()
				if err != nil {
					return
				}
				go func() {
					defer c.Close()
					c.SetDeadline(time.Now().Add(5 * time.Second))
					_ = c.(*tls.Conn).Handshake()
				}()
			}
		}()
	}
	fmt.Println("ready")
	select {}
}
