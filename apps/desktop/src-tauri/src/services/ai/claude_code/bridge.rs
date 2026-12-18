//! El puente: Claude Code arranca la propia app de Flux como servidor MCP (por stdio), y ese
//! proceso solo pasa los mensajes, en los dos sentidos, al socket de la app que lo pidió.
//! Así las herramientas se ejecutan en la app abierta, sobre el flujo que se está editando.

use std::io::{self, Write};
use std::net::{Shutdown, TcpStream};
use std::thread;

/// El argumento con el que la app arranca como puente: `<FLAG> <puerto> <token>`.
pub const FLAG: &str = "--claude-code-bridge";

/// Devuelve el código de salida del proceso.
pub fn run(args: &[String]) -> i32 {
    let (Some(port), Some(token)) = (args.first().and_then(|p| p.parse::<u16>().ok()), args.get(1)) else {
        eprintln!("uso: {FLAG} <puerto> <token>");
        return 2;
    };
    let mut socket = match TcpStream::connect(("127.0.0.1", port)) {
        Ok(socket) => socket,
        Err(error) => {
            eprintln!("Flux no responde: {error}");
            return 1;
        }
    };
    if writeln!(socket, "{token}").is_err() {
        return 1;
    }
    let Ok(mut from_app) = socket.try_clone() else { return 1 };
    // De la app a Claude Code. Termina cuando la app cierra el socket.
    let replies = thread::spawn(move || {
        let _ = io::copy(&mut from_app, &mut io::stdout().lock());
    });
    // De Claude Code a la app. Termina cuando Claude Code cierra stdin.
    let _ = io::copy(&mut io::stdin().lock(), &mut socket);
    let _ = socket.shutdown(Shutdown::Write);
    let _ = replies.join();
    0
}
