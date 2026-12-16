import type { DiscordBridgeConfig } from './tauri';

function cleanRoleIds(roles: string[] | undefined): string[] {
    if (!Array.isArray(roles)) return [];
    return roles.map((r) => r.trim()).filter(Boolean);
}

/**
 * Normalizes user-entered Discord Bridge configuration values before saving or toggling.
 */
export function normalizeDiscordBridgeConfig(config: DiscordBridgeConfig): DiscordBridgeConfig {
    const normalized: DiscordBridgeConfig = {
        ...config,
        bot_token: config.bot_token.trim(),
        guild_id: config.guild_id.trim(),
        channel_id: config.channel_id.trim(),
        admin_channel_id: (config.admin_channel_id ?? '').trim(),
        server_list_channel_id: (config.server_list_channel_id ?? '').trim(),
        server_list_message_id: (config.server_list_message_id ?? '').trim(),
        player_list_channel_id: (config.player_list_channel_id ?? '').trim(),
        player_list_message_id: (config.player_list_message_id ?? '').trim(),
        admin_role_ids: cleanRoleIds(config.admin_role_ids),
        moderator_role_ids: cleanRoleIds(config.moderator_role_ids),
    };

    if (normalized.notifications_channel_id !== undefined) {
        normalized.notifications_channel_id = normalized.notifications_channel_id.trim();
    }
    if (normalized.status_update_interval !== undefined && normalized.status_update_interval <= 0) {
        normalized.status_update_interval = 60;
    }

    return normalized;
}

export function canEnableDiscordBridge(config: Pick<DiscordBridgeConfig, 'bot_token'>): boolean {
    return config.bot_token.trim().length > 0;
}

export function isDiscordBridgeActive(
    config: Pick<DiscordBridgeConfig, 'enabled' | 'bot_token'>,
    isRunning: boolean
): boolean {
    return isRunning || (config.enabled && canEnableDiscordBridge(config));
}

export function resolveDiscordToggleAction(
    config: Pick<DiscordBridgeConfig, 'enabled' | 'bot_token'>,
    isRunning: boolean
): 'stop' | 'start' | 'missing_token' {
    if (isDiscordBridgeActive(config, isRunning)) {
        return 'stop';
    }
    return canEnableDiscordBridge(config) ? 'start' : 'missing_token';
}
