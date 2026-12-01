//! Thin `#[tauri::command]` handlers. They only forward arguments to services or repositories.

pub(crate) mod activity;
pub(crate) mod app;
pub(crate) mod attachment;
pub(crate) mod bitbucket;
pub(crate) mod board;
pub(crate) mod code_link;
pub(crate) mod config;
pub(crate) mod connection;
pub(crate) mod favorite_ticket;
pub(crate) mod mcp;
pub(crate) mod project;
pub(crate) mod report;
pub(crate) mod statistic;
pub(crate) mod tag;
pub(crate) mod ticket;
pub(crate) mod time_entry;
pub(crate) mod window;
pub(crate) mod work_node;
pub(crate) mod work_section;
pub(crate) mod work_package;
