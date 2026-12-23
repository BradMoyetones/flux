pub mod ai;
pub mod approvals;
pub mod window;
pub mod workflows;
pub mod execution;
pub mod google;
pub mod mcp;
pub mod whatsapp;
pub mod profile;
pub mod config;
pub mod scheduler;
pub mod notifications;
pub mod oauth;
pub mod runs;
pub mod nodes;
pub mod scripts;

pub fn get_handlers() -> impl Fn(tauri::ipc::Invoke) -> bool {
    tauri::generate_handler![
        window::minimize_window,
        window::close_window,
        window::close_splashscreen,
        window::toggle_fullscreen,
        window::set_run_in_background,
        config::cmd_get_config,
        config::cmd_patch_config,
        config::cmd_list_timezones,
        config::cmd_list_variables,
        config::cmd_save_variable,
        config::cmd_delete_variable,
        config::cmd_factory_reset,
        profile::process_and_save_avatar,
        workflows::cmd_get_workspaces,
        workflows::cmd_add_workspace,
        workflows::cmd_remove_workspace,
        workflows::cmd_scan_workflows,
        workflows::cmd_resync_workspaces,
        workflows::cmd_create_workflow,
        workflows::cmd_save_workflow,
        workflows::cmd_rename_workflow,
        workflows::cmd_get_workflow,
        workflows::cmd_workflow_choices,
        workflows::cmd_upgrade_workflow,
        workflows::cmd_open_workspace,
        workflows::cmd_delete_workflow,
        execution::cmd_execute_workflow,
        execution::cmd_stop_workflow,
        execution::cmd_get_active_workflows,
        execution::cmd_test_node,
        execution::cmd_stop_test,
        nodes::cmd_list_nodes,
        nodes::cmd_import_node,
        nodes::cmd_export_node,
        nodes::cmd_connector_users,
        scripts::cmd_script_allowed,
        scripts::cmd_script_allow,
        scripts::cmd_script_params,
        runs::cmd_list_runs,
        runs::cmd_get_run,
        runs::cmd_node_rounds,
        runs::cmd_whole_result,
        runs::cmd_clear_runs,
        whatsapp::cmd_wa_list_accounts,
        whatsapp::cmd_wa_start,
        whatsapp::cmd_wa_stop,
        whatsapp::cmd_wa_remove,
        whatsapp::cmd_wa_contacts,
        whatsapp::cmd_wa_groups,
        google::cmd_google_setup,
        google::cmd_google_connect,
        google::cmd_google_cancel,
        google::cmd_google_disconnect,
        mcp::cmd_mcp_connect,
        mcp::cmd_mcp_cancel,
        mcp::cmd_mcp_remove,
        mcp::cmd_mcp_tools,
        mcp::cmd_mcp_allow,
        oauth::cmd_oauth_connect,
        oauth::cmd_oauth_cancel,
        oauth::cmd_oauth_remove,
        scheduler::cmd_schedule_workflow,
        scheduler::cmd_unschedule_workflow,
        scheduler::cmd_next_run,
        window::cmd_get_terminal_history,
        window::cmd_preview_html,
        window::cmd_save_file,
        notifications::cmd_test_notification,
        approvals::cmd_list_approvals,
        approvals::cmd_answer_approval,
        ai::cmd_ai_keys,
        ai::cmd_ai_save_key,
        ai::cmd_ai_delete_key,
        ai::cmd_ai_fetch,
        ai::cmd_ai_abort,
        ai::cmd_claude_code_status,
        ai::cmd_claude_code_models,
        ai::cmd_claude_code_run,
        ai::cmd_claude_code_tool_result,
        ai::cmd_claude_code_stop,
        ai::cmd_ai_chats,
        ai::cmd_ai_chat,
        ai::cmd_ai_save_chat,
        ai::cmd_ai_delete_chat,
    ]
}
