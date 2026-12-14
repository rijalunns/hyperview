use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollRequest {
    pub name: String,
    pub hostname: String,
    pub ip: String,
    pub os: String,
    pub env: String,
    pub provider: String,
    pub cpu_cores: usize,
    pub agent_version: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnrollResponse {
    pub server_id: String,
    pub agent_token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsPayload {
    pub cpu: f64,
    pub ram: f64,
    pub disk: f64,
    pub swap: f64,
    pub load1: f64,
    pub net_in: f64,
    pub net_out: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ServiceStatus {
    pub name: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ProcessInfo {
    pub pid: u32,
    pub user: String,
    pub cpu: f64,
    pub mem: f64,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContainerInfo {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub cpu: String,
    pub mem: String,
    pub mem_usage: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LogItem {
    pub service: String,
    pub level: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatPayload {
    pub server_id: String,
    pub agent_version: String,
    pub hostname: String,
    pub ip: String,
    pub os: String,
    pub cpu_cores: usize,
    pub ram_total_gb: u64,
    pub disk_total_gb: u64,
    pub uptime_sec: u64,
    pub metrics: MetricsPayload,
    pub services: Vec<ServiceStatus>,
    pub processes: Vec<ProcessInfo>,
    pub containers: Vec<ContainerInfo>,
    pub logs: Vec<LogItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTask {
    pub job_id: String,
    pub command: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TasksResponse {
    #[serde(default)]
    pub tasks: Vec<AgentTask>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskResultRequest {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}
