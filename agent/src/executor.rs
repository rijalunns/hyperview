use crate::guardrail::is_command_blocked;
use crate::metrics::truncate_tail_utf8;
use crate::protocol::TaskResultRequest;
use std::io::Read;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

fn read_pipe<R: Read + Send + 'static>(mut reader: R) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = reader.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    })
}

pub fn run_shell_command(cmd: &str, timeout_secs: u64) -> TaskResultRequest {
    if is_command_blocked(cmd) {
        return TaskResultRequest {
            exit_code: 126,
            stdout: String::new(),
            stderr: "Blocked by local agent guardrail".to_string(),
        };
    }

    let mut child = match Command::new("bash")
        .args(["-c", cmd])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            return TaskResultRequest {
                exit_code: 1,
                stdout: String::new(),
                stderr: format!("Failed to spawn bash: {e}"),
            }
        }
    };

    let stdout_handle = child.stdout.take().map(read_pipe);
    let stderr_handle = child.stderr.take().map(read_pipe);

    let timeout = Duration::from_secs(timeout_secs.max(1));
    let start = Instant::now();
    let mut timed_out = false;
    let exit_code;

    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_code = status.code().unwrap_or(1);
                break;
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    exit_code = 124;
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
            Err(e) => {
                return TaskResultRequest {
                    exit_code: 1,
                    stdout: String::new(),
                    stderr: format!("Error waiting for command: {e}"),
                };
            }
        }
    }

    let stdout_raw = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let mut stderr_raw = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if timed_out {
        if !stderr_raw.is_empty() && !stderr_raw.ends_with('\n') {
            stderr_raw.push('\n');
        }
        stderr_raw.push_str(&format!("Command timed out after {timeout_secs}s"));
    }

    TaskResultRequest {
        exit_code,
        stdout: truncate_tail_utf8(&stdout_raw, 4000),
        stderr: truncate_tail_utf8(&stderr_raw, 4000),
    }
}
