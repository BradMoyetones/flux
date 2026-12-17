//! Variables que se usan en los nodos como `{{vars.nombre}}`. Las normales están en la
//! configuración; de las secretas la configuración solo guarda el nombre.

use tauri::AppHandle;

use crate::errors::AppError;
use crate::state::{AppState, GlobalVariable};
use crate::storage::secrets::{SecretMap, Secrets};

pub fn save(
    app: &AppHandle,
    state: &AppState,
    previous: Option<&str>,
    variable: GlobalVariable,
) -> Result<Vec<GlobalVariable>, AppError> {
    let mut variables = state.config.read(|c| c.variables.clone());
    put(&mut variables, &state.secrets, previous, variable)?;
    state.config.update(app, |c| c.variables = variables.clone())?;
    Ok(variables)
}

pub fn delete(app: &AppHandle, state: &AppState, key: &str) -> Result<Vec<GlobalVariable>, AppError> {
    let mut variables = state.config.read(|c| c.variables.clone());
    if variables.iter().any(|v| v.key == key && v.secret) {
        state.secrets.update(|secrets| {
            secrets.remove(key);
            Ok(())
        })?;
    }
    variables.retain(|v| v.key != key);
    state.config.update(app, |c| c.variables = variables.clone())?;
    Ok(variables)
}

/// La variable con su valor real, para el motor.
pub fn lookup(state: &AppState, key: &str) -> Result<GlobalVariable, String> {
    let mut variable = state
        .config
        .read(|c| c.variables.iter().find(|v| v.key == key).cloned())
        .ok_or_else(|| format!("La variable '{key}' no existe. Créala en Ajustes"))?;
    if variable.secret {
        variable.value = state
            .secrets
            .get(key)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("El secreto '{key}' no está en el llavero de este equipo. Vuelve a escribirlo en Ajustes"))?;
    }
    Ok(variable)
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidConfig(message.into())
}

fn put(
    variables: &mut Vec<GlobalVariable>,
    secrets: &Secrets,
    previous: Option<&str>,
    mut variable: GlobalVariable,
) -> Result<(), AppError> {
    let key = variable.key.clone();
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(invalid("El nombre solo puede tener letras sin tilde, números, guiones y guiones bajos"));
    }
    if variables.iter().any(|v| v.key == key && previous != Some(v.key.as_str())) {
        return Err(invalid(format!("Ya existe una variable llamada '{key}'")));
    }
    let position = variables.iter().position(|v| previous == Some(v.key.as_str()));
    let was_secret = position.is_some_and(|i| variables[i].secret);

    if variable.secret || was_secret {
        let value = std::mem::take(&mut variable.value);
        let secret = variable.secret;
        // Vacío significa "sin cambios", porque la interfaz no conoce el valor guardado.
        variable.value = secrets.update(|stored: &mut SecretMap| {
            let before = previous.filter(|_| was_secret).and_then(|p| stored.remove(p));
            match (secret, value.is_empty()) {
                (true, false) => stored.insert(key, value),
                (true, true) => {
                    stored.insert(key, before.ok_or_else(|| invalid("Escribe el valor del secreto"))?)
                }
                (false, true) => return Err(invalid("Escribe el valor: un secreto guardado no se puede mostrar")),
                (false, false) => return Ok(value),
            };
            Ok(String::new())
        })?;
    }
    match position {
        Some(i) => variables[i] = variable,
        None => variables.push(variable),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::secrets::tests::{secrets_in, FakeVault};

    fn var(key: &str, value: &str, secret: bool) -> GlobalVariable {
        GlobalVariable { key: key.into(), value: value.into(), secret }
    }

    #[test]
    fn a_secret_value_only_lives_in_the_keychain() {
        let secrets = secrets_in(&FakeVault::default());
        let mut vars = vec![var("sede", "norte", false)];

        put(&mut vars, &secrets, None, var("clave", "s3creta", true)).unwrap();
        assert_eq!(vars[1].value, "");
        assert_eq!(secrets.get("clave").unwrap().as_deref(), Some("s3creta"));

        // Renombrar sin escribir el valor lo conserva.
        put(&mut vars, &secrets, Some("clave"), var("password", "", true)).unwrap();
        assert_eq!((vars.len(), vars[1].key.as_str()), (2, "password"));
        assert_eq!(secrets.get("password").unwrap().as_deref(), Some("s3creta"));
        assert_eq!(secrets.get("clave").unwrap(), None);

        // Dejar de ser secreta exige volver a escribirla, y la quita del llavero.
        assert!(put(&mut vars, &secrets, Some("password"), var("password", "", false)).is_err());
        assert!(secrets.get("password").unwrap().is_some());
        put(&mut vars, &secrets, Some("password"), var("password", "visible", false)).unwrap();
        assert_eq!(vars[1].value, "visible");
        assert_eq!(secrets.get("password").unwrap(), None);
    }

    #[test]
    fn rejects_names_that_would_not_work_in_a_flow() {
        let secrets = secrets_in(&FakeVault::default());
        let mut vars = vec![var("sede", "norte", false), var("otra", "x", false)];
        for key in ["", "con espacio", "a.b", "sede"] {
            assert!(put(&mut vars, &secrets, None, var(key, "x", false)).is_err(), "{key}");
        }
        assert!(put(&mut vars, &secrets, Some("otra"), var("sede", "x", false)).is_err());
        assert!(put(&mut vars, &secrets, None, var("nueva", "", true)).is_err());
        assert_eq!(vars.len(), 2);
    }
}
