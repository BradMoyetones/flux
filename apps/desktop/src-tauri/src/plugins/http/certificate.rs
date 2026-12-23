//! El certificado con el que se identifica un nodo ante un servidor que lo pide.

use std::path::Path;
use std::sync::Arc;

use base64::prelude::{Engine, BASE64_STANDARD};
use p12_keystore::error::Error;
use p12_keystore::{KeyStore, Pkcs12ImportPolicy};
use pkcs8::EncryptedPrivateKeyInfoRef;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{ring, WebPkiSupportedAlgorithms};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use rustls::sign::{CertifiedKey, SingleCertAndKey};
use rustls::{ClientConfig, DigitallySignedStruct, SignatureScheme};
use serde_json::{json, Value};

use super::plugin::Config;
use super::send::read_file;

pub struct Certificate {
    identity: Arc<SingleCertAndKey>,
    pub file: String,
    subject: String,
    expires: chrono::DateTime<chrono::Utc>,
}

/// El certificado seguido de los que lo firman, y su clave.
type Parts = (Vec<CertificateDer<'static>>, PrivateKeyDer<'static>);

/// El que elige el nodo, si elige alguno.
pub async fn load(config: &Config) -> Result<Option<Certificate>, String> {
    let (path, key_path, password) = (config.certificate_file.trim(), config.certificate_key.trim(), config.certificate_password.clone());
    let (name, key_name) = (name_of(path), name_of(if key_path.is_empty() { path } else { key_path }));
    if config.certificate == "none" {
        return Ok(None);
    }
    let is_p12 = config.certificate == "p12";
    let file = read_file(path).await?;
    let key_file = if is_p12 || key_path.is_empty() { None } else { Some(read_file(key_path).await?) };
    // Sacar la clave de una contraseña cuesta a propósito.
    let opened = tokio::task::spawn_blocking(move || {
        let (certs, key) = match is_p12 {
            true => from_p12(&file, &password, &name)?,
            false => (certs_of(&file, &name)?, key_of(key_file.as_ref().unwrap_or(&file), &password, &key_name)?),
        };
        ready(certs, key, name)
    });
    opened.await.map_err(|e| e.to_string())?.map(Some)
}

fn name_of(path: &str) -> String {
    Path::new(path).file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn from_p12(file: &[u8], password: &str, name: &str) -> Result<Parts, String> {
    let store = KeyStore::from_pkcs12(file, password, Pkcs12ImportPolicy::Strict).map_err(|e| match e {
        Error::MacError(_) => format!("La contraseña de «{name}» no es correcta"),
        _ => format!("«{name}» no se pudo leer como .p12 o .pfx: {e}"),
    })?;
    let (_, chain) = store.private_key_chain().ok_or_else(|| format!("«{name}» no trae un certificado con su clave privada"))?;
    let certs: Vec<_> = chain.certs().iter().map(|cert| CertificateDer::from(cert.as_der().to_vec())).collect();
    if certs.is_empty() {
        return Err(format!("«{name}» trae una clave, pero no su certificado"));
    }
    Ok((certs, PrivatePkcs8KeyDer::from(chain.key().as_der().to_vec()).into()))
}

fn certs_of(file: &[u8], name: &str) -> Result<Vec<CertificateDer<'static>>, String> {
    let certs = CertificateDer::pem_slice_iter(file).collect::<Result<Vec<_>, _>>();
    let certs = certs.map_err(|e| format!("«{name}» no es un PEM válido: {e}"))?;
    if certs.is_empty() {
        return Err(format!("«{name}» no trae un certificado en formato PEM. Si es un .p12 o un .pfx, elige esa opción"));
    }
    Ok(certs)
}

fn key_of(file: &[u8], password: &str, name: &str) -> Result<PrivateKeyDer<'static>, String> {
    let text = String::from_utf8_lossy(file);
    if text.contains("Proc-Type: 4,ENCRYPTED") {
        // shortcut: no se descifra el formato propio de OpenSSL (MD5), si se pide a menudo, hacerlo aquí.
        return Err(format!(
            "La clave de «{name}» está cifrada con un formato antiguo. Conviértela con: openssl pkcs8 -topk8 -v2 aes-256-cbc -in {name} -out nueva.key"
        ));
    }
    let encrypted = text.split_once("-----BEGIN ENCRYPTED PRIVATE KEY-----").and_then(|(_, rest)| rest.split_once("-----END"));
    let Some((encrypted, _)) = encrypted else {
        return PrivateKeyDer::from_pem_slice(file)
            .map_err(|_| format!("«{name}» no trae la clave privada. Si está en otro archivo, elígelo en «Clave privada»"));
    };
    let der = BASE64_STANDARD.decode(encrypted.split_whitespace().collect::<String>()).map_err(|e| format!("«{name}» no es un PEM válido: {e}"))?;
    let info = EncryptedPrivateKeyInfoRef::try_from(der.as_slice()).map_err(|e| format!("La clave de «{name}» no es válida: {e}"))?;
    let key = info.decrypt(password).map_err(|e| match e {
        pkcs8::Error::EncryptedPrivateKey(e) if e != pkcs8::pkcs5::Error::DecryptFailed => format!("El cifrado de la clave de «{name}» no se admite: {e}"),
        _ if password.is_empty() => format!("La clave de «{name}» tiene contraseña: escríbela en Ajustes"),
        _ => format!("La contraseña de la clave de «{name}» no es correcta"),
    })?;
    Ok(PrivatePkcs8KeyDer::from(key.as_bytes().to_vec()).into())
}

/// Comprueba que la clave es la del certificado y los prepara para la conexión.
fn ready(certs: Vec<CertificateDer<'static>>, key: PrivateKeyDer<'static>, name: String) -> Result<Certificate, String> {
    let key = ring::default_provider().key_provider.load_private_key(key).map_err(|e| format!("La clave de «{name}» no se puede usar: {e}"))?;
    let (_, own) = x509_parser::parse_x509_certificate(&certs[0]).map_err(|e| format!("«{name}» no trae un certificado válido: {e}"))?;
    // rustls también lo comprueba, pero de paso rechaza los X.509 v1, que muchos servidores propios usan.
    if key.public_key().is_some_and(|public| public.as_ref() != own.public_key().raw) {
        return Err(format!("La clave privada no es la del certificado «{name}»"));
    }
    let common = own.subject().iter_common_name().find_map(|cn| cn.as_str().ok());
    let subject = common.map_or_else(|| own.subject().to_string(), |cn| format!("CN={cn}"));
    let expires = chrono::DateTime::from_timestamp(own.validity().not_after.timestamp(), 0).unwrap_or_default();
    Ok(Certificate { identity: Arc::new(CertifiedKey::new(certs, key).into()), file: name, subject, expires })
}

impl Certificate {
    /// Lo que haría reqwest con su `Identity`, que no admite todos los certificados.
    pub fn tls(&self, config: &Config) -> Result<ClientConfig, String> {
        let provider = Arc::new(ring::default_provider());
        let verifier: Arc<dyn ServerCertVerifier> = match config.ignore_ssl_errors {
            true => Arc::new(Anyone(provider.signature_verification_algorithms)),
            false => Arc::new(rustls_platform_verifier::Verifier::new(provider.clone()).map_err(|e| e.to_string())?),
        };
        let builder = ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions().map_err(|e| e.to_string())?;
        let mut tls = builder.dangerous().with_custom_certificate_verifier(verifier).with_client_cert_resolver(self.identity.clone());
        let protocols: &[&str] = match config.http_version.as_str() {
            "http1" => &["http/1.1"],
            "http2" => &["h2"],
            _ => &["h2", "http/1.1"],
        };
        tls.alpn_protocols = protocols.iter().map(|name| name.as_bytes().to_vec()).collect();
        Ok(tls)
    }

    pub fn describe(&self) -> Value {
        json!({ "file": self.file, "subject": self.subject, "expiresAt": self.expires.to_rfc3339() })
    }

    /// Cuándo caducó, si ya lo hizo.
    pub fn expired(&self) -> Option<String> {
        (self.expires < chrono::Utc::now()).then(|| self.expires.format("%d/%m/%Y").to_string())
    }
}

/// Con «Ignorar errores SSL»: no comprueba quién es el servidor.
#[derive(Debug)]
struct Anyone(WebPkiSupportedAlgorithms);

impl ServerCertVerifier for Anyone {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(&self, _: &[u8], _: &CertificateDer<'_>, _: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        // También los que solo saben firmar los servidores antiguos.
        [self.0.supported_schemes(), vec![SignatureScheme::RSA_PKCS1_SHA1, SignatureScheme::ECDSA_SHA1_Legacy]].concat()
    }
}
