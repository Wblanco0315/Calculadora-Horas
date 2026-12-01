//! PocketProject Tauri backend. See `docs/backend.md` for the layer overview.

mod app;
mod bitbucket;
mod command;
mod ipc;
mod model;
mod openproject;
mod repository;
mod service;

use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

use crate::command::{
    activity, app as app_command, attachment, bitbucket as bitbucket_command, board, config, connection, favorite_ticket, mcp,
    code_link, project, report, statistic, tag, ticket, time_entry, window as window_command, work_node, work_section,
    work_package,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch (shortcut, autostart) exits and brings the
        // running instance's window back instead of opening another one.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            app::window::show_main_window(app);
        }))
        // Application log: stdout in development and `pocketproject.log` in the app log folder,
        // rotated at 2 MB keeping 5 files. The frontend writes to it through @tauri-apps/plugin-log.
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: Some("pocketproject".into()) }),
                ])
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(RotationStrategy::KeepSome(5))
                .build(),
        )
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .setup(app::setup::setup)
        .on_window_event(app::window::handle_window_event)
        .invoke_handler(tauri::generate_handler![
            config::get_app_config,
            config::save_app_config,
            config::check_is_configured,
            connection::test_openproject_connection,
            activity::get_activities,
            activity::save_activity,
            activity::delete_activity,
            activity::clear_activities,
            activity::purge_synced_activities,
            ticket::fetch_ticket_info,
            ticket::fetch_ticket_context,
            attachment::fetch_attachment_content,
            attachment::download_work_package_attachment,
            project::fetch_openproject_projects,
            time_entry::fetch_time_entry_activities,
            time_entry::create_time_entry,
            work_package::update_work_package_status,
            work_package::update_work_package_version,
            project::fetch_project_versions,
            project::fetch_statuses,
            board::fetch_project_boards,
            board::fetch_board_columns,
            board::move_work_package_to_board_column,
            work_package::fetch_work_package_form,
            work_package::fetch_work_package_revisions,
            work_package::search_work_packages,
            work_package::fetch_work_package_update_stream,
            work_package::update_work_package,
            work_package::add_work_package_comment,
            attachment::upload_work_package_attachment,
            work_package::fetch_work_package_cost_summary,
            connection::fetch_current_user_id,
            time_entry::update_work_package_time_entry,
            report::fetch_time_cost_report_entries,
            report::fetch_work_package_time_entries,
            config::get_database_path,
            activity::get_ai_stats,
            statistic::get_time_statistics,
            statistic::refresh_time_statistics,
            window_command::resize_window,
            window_command::set_window_bounds,
            window_command::set_window_restore_size,
            favorite_ticket::get_favorite_tickets,
            favorite_ticket::save_favorite_ticket,
            favorite_ticket::delete_favorite_ticket,
            mcp::install_mcp_to_client,
            mcp::inject_ai_rules,
            mcp::get_mcp_contract,
            mcp::get_mcp_status,
            mcp::refresh_mcp_rules,
            work_node::get_work_tree,
            work_node::save_work_node,
            work_node::move_work_node,
            work_node::set_work_node_archived,
            work_node::delete_work_node,
            work_section::get_work_sections,
            work_section::save_work_section,
            work_section::save_work_section_content,
            work_section::reorder_work_sections,
            work_section::delete_work_section,
            work_section::get_work_section_data,
            work_section::save_kanban_column,
            work_section::reorder_kanban_columns,
            work_section::delete_kanban_column,
            work_section::save_work_item,
            work_section::move_work_item,
            work_section::delete_work_item,
            work_section::save_work_event,
            work_section::delete_work_event,
            work_section::get_work_templates,
            work_section::save_work_template,
            work_section::delete_work_template,
            tag::save_tag_category,
            tag::delete_tag_category,
            tag::save_tag,
            tag::delete_tag,
            bitbucket_command::get_bitbucket_config,
            bitbucket_command::save_bitbucket_config,
            bitbucket_command::test_bitbucket_connection,
            bitbucket_command::get_bitbucket_workspaces,
            bitbucket_command::get_bitbucket_repositories,
            code_link::search_code_refs,
            code_link::get_code_link_suggestions,
            code_link::get_code_links,
            code_link::get_ticket_code_links,
            code_link::get_work_node_code_links,
            code_link::link_code_ref,
            code_link::update_code_link,
            code_link::set_code_link_ticket_info,
            code_link::unlink_code_ref,
            code_link::refresh_code_links,
            app_command::exit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
