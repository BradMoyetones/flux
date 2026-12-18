// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Claude Code arranca la app como puente hacia las herramientas de Flux (ver `claude_code::bridge`).
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some(flux_lib::CLAUDE_CODE_BRIDGE) {
        std::process::exit(flux_lib::claude_code_bridge(&args[1..]));
    }
    flux_lib::run()
}
