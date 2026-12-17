[ca_req]
prompt = no
distinguished_name = ca_name
x509_extensions = ca_cert

[ca_name]
CN = MyStack Local CA

[ca_cert]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always

[site_req]
prompt = no
distinguished_name = site_name

[site_name]
CN = {{host}}

[server_cert]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = DNS:{{host}}
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid,issuer
