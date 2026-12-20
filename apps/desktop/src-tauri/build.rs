fn main() {
    let is = |key: &str, value: &str| std::env::var(key).is_ok_and(|found| found == value);
    if is("PROFILE", "debug") && is("CARGO_CFG_TARGET_ENV", "msvc") {
        // El programa de las pruebas no lleva el manifiesto de la app, y sin él Windows no tiene una
        // función de diálogos que enlaza Tauri: que solo la busque si alguien la usa.
        println!("cargo:rustc-link-arg=/DELAYLOAD:comctl32.dll");
        println!("cargo:rustc-link-arg=delayimp.lib");
    }
    tauri_build::build()
}
