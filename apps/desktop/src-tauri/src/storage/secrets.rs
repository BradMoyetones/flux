//! Valores secretos, guardados en el llavero del sistema (Llavero de macOS, Administrador
//! de credenciales de Windows, Secret Service en Linux).
//!
//! Van todos en un solo elemento: macOS pide permiso por cada elemento cuando cambia la
//! firma de la app, es decir, en cada actualización.
// shortcut: Windows admite 2560 bytes por elemento; si no bastan, guardar uno por variable.

use std::collections::BTreeMap;
use std::sync::Mutex;

use keyring::Entry;

use crate::errors::AppError;

pub type SecretMap = BTreeMap<String, String>;

/// Dónde se guarda el texto con todos los secretos.
trait Vault: Send + Sync {
    fn read(&self) -> Result<Option<String>, String>;
    /// `None` borra el elemento.
    fn write(&self, content: Option<&str>) -> Result<(), String>;
}

struct Keychain {
    service: String,
    account: String,
}

impl Keychain {
    fn entry(&self) -> Result<Entry, String> {
        Entry::new(&self.service, &self.account).map_err(|e| e.to_string())
    }
}

impl Vault for Keychain {
    fn read(&self) -> Result<Option<String>, String> {
        match self.entry()?.get_password() {
            Ok(content) => Ok(Some(content)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn write(&self, content: Option<&str>) -> Result<(), String> {
        let entry = self.entry()?;
        match content {
            Some(content) => entry.set_password(content).map_err(|e| e.to_string()),
            None => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(e) => Err(e.to_string()),
            },
        }
    }
}

pub struct Secrets {
    vault: Box<dyn Vault>,
    /// Se lee del llavero la primera vez que hace falta.
    cache: Mutex<Option<SecretMap>>,
}

impl Secrets {
    /// Un elemento del llavero por uso: `account` lo distingue dentro de la app.
    pub fn in_keychain(service: &str, account: &str) -> Self {
        let keychain = Keychain { service: service.to_string(), account: account.to_string() };
        Self { vault: Box::new(keychain), cache: Mutex::default() }
    }

    fn load(&self) -> Result<SecretMap, AppError> {
        let Some(content) = self.vault.read().map_err(unavailable)? else { return Ok(SecretMap::new()) };
        serde_json::from_str(&content).map_err(|_| unavailable("su contenido no se puede leer".into()))
    }

    pub fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if cache.is_none() {
            *cache = Some(self.load()?);
        }
        Ok(cache.as_ref().and_then(|secrets| secrets.get(key).cloned()))
    }

    /// Aplica `change` y lo guarda. Si algo falla, todo queda como estaba.
    pub fn update<R>(&self, change: impl FnOnce(&mut SecretMap) -> Result<R, AppError>) -> Result<R, AppError> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        let before = match cache.take() {
            Some(secrets) => secrets,
            None => self.load()?,
        };
        let mut after = before.clone();
        let result = change(&mut after).and_then(|result| {
            if after != before {
                let content = (!after.is_empty()).then(|| serde_json::to_string(&after)).transpose()?;
                self.vault.write(content.as_deref()).map_err(unavailable)?;
            }
            Ok(result)
        });
        *cache = Some(if result.is_ok() { after } else { before });
        result
    }

    pub fn wipe(&self) -> Result<(), AppError> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        self.vault.write(None).map_err(unavailable)?;
        *cache = None;
        Ok(())
    }
}

fn unavailable(reason: String) -> AppError {
    AppError::Storage(format!("No se pudo usar el llavero del sistema: {reason}"))
}

#[cfg(test)]
pub mod tests {
    use std::sync::Arc;

    use super::*;

    /// Llavero de mentira. Los tests nunca tocan el del sistema.
    #[derive(Default, Clone)]
    pub struct FakeVault {
        pub content: Arc<Mutex<Option<String>>>,
        pub locked: Arc<Mutex<bool>>,
    }

    impl Vault for FakeVault {
        fn read(&self) -> Result<Option<String>, String> {
            if *self.locked.lock().unwrap() { Err("bloqueado".into()) } else { Ok(self.content.lock().unwrap().clone()) }
        }
        fn write(&self, content: Option<&str>) -> Result<(), String> {
            if *self.locked.lock().unwrap() {
                return Err("bloqueado".into());
            }
            *self.content.lock().unwrap() = content.map(String::from);
            Ok(())
        }
    }

    pub fn secrets_in(vault: &FakeVault) -> Secrets {
        Secrets { vault: Box::new(vault.clone()), cache: Mutex::default() }
    }

    fn set(secrets: &Secrets, key: &str, value: &str) -> Result<(), AppError> {
        secrets.update(|map| {
            map.insert(key.into(), value.into());
            Ok(())
        })
    }

    #[test]
    fn secrets_survive_a_restart_and_a_failed_write_changes_nothing() {
        let vault = FakeVault::default();
        let secrets = secrets_in(&vault);
        set(&secrets, "clave", "uno").unwrap();

        *vault.locked.lock().unwrap() = true;
        assert!(set(&secrets, "clave", "dos").is_err());
        assert_eq!(secrets.get("clave").unwrap().as_deref(), Some("uno"));
        // Un llavero bloqueado es un error, no "no hay secretos": si no, se pisarían.
        assert!(secrets_in(&vault).get("clave").is_err());
        assert!(set(&secrets_in(&vault), "otra", "x").is_err());

        *vault.locked.lock().unwrap() = false;
        assert_eq!(secrets_in(&vault).get("clave").unwrap().as_deref(), Some("uno"));
        secrets.wipe().unwrap();
        assert!(vault.content.lock().unwrap().is_none());
    }
}
