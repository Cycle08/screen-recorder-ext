import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const zipPath = path.resolve(process.argv[2]);
const crxPath = path.resolve(process.argv[3]);
const pemPath = path.resolve(process.argv[4]);

function encodeVarint(n) {
  const bytes = [];
  let v = BigInt(n);
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return Buffer.from(bytes);
}

function pbBytes(fieldNum, buf) {
  const tag = encodeVarint((fieldNum << 3) | 2);
  const len = encodeVarint(buf.length);
  return Buffer.concat([tag, len, buf]);
}

// Generate or reuse RSA-2048 key
let privateKeyPem;
if (fs.existsSync(pemPath)) {
  privateKeyPem = fs.readFileSync(pemPath, 'utf8');
} else {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'der' },
  });
  privateKeyPem = privateKey;
  fs.writeFileSync(pemPath, privateKeyPem, 'utf8');
}

const privKey = crypto.createPrivateKey(privateKeyPem);
const pubKeyDer = crypto.createPublicKey(privKey).export({ type: 'spki', format: 'der' });

// CRX ID is the first 16 bytes of SHA-256(public_key_der)
const crxId = crypto.createHash('sha256').update(pubKeyDer).digest().subarray(0, 16);
const extId = Array.from(crxId)
  .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 0x0f)))
  .join('');

// SignedData protobuf: field 1 = crx_id
const signedHeaderData = pbBytes(1, crxId);

const zipBuf = fs.readFileSync(zipPath);

// Sign: "CRX3 SignedData\x00" + uint32le(signedHeaderData.length) + signedHeaderData + zipBuf
const prefix = Buffer.from('CRX3 SignedData\x00', 'ascii');
const signedLenBuf = Buffer.alloc(4);
signedLenBuf.writeUInt32LE(signedHeaderData.length, 0);

const signer = crypto.createSign('RSA-SHA256');
signer.update(prefix);
signer.update(signedLenBuf);
signer.update(signedHeaderData);
signer.update(zipBuf);
const signature = signer.sign(privKey);

// AsymmetricKeyProof protobuf: field 1 = public_key, field 2 = signature
const proof = Buffer.concat([pbBytes(1, pubKeyDer), pbBytes(2, signature)]);

// CrxFileHeader protobuf: field 2 = sha256_with_rsa (proof), field 10000 = signed_header_data
const header = Buffer.concat([pbBytes(2, proof), pbBytes(10000, signedHeaderData)]);

// CRX3 file: "Cr24" + uint32le(3) + uint32le(header.length) + header + zipBuf
const magic = Buffer.from('Cr24', 'ascii');
const versionBuf = Buffer.alloc(4);
versionBuf.writeUInt32LE(3, 0);
const headerLenBuf = Buffer.alloc(4);
headerLenBuf.writeUInt32LE(header.length, 0);

const crxBuf = Buffer.concat([magic, versionBuf, headerLenBuf, header, zipBuf]);
fs.writeFileSync(crxPath, crxBuf);

// Verify signature round-trip
const verifier = crypto.createVerify('RSA-SHA256');
verifier.update(prefix);
verifier.update(signedLenBuf);
verifier.update(signedHeaderData);
verifier.update(zipBuf);
const valid = verifier.verify(crypto.createPublicKey(privKey), signature);
if (!valid) throw new Error('CRX3 signature self-check failed');

console.log(`CRX3 built: ${crxPath} (${crxBuf.length} bytes), extension ID: ${extId}, signature verified: ${valid}`);
