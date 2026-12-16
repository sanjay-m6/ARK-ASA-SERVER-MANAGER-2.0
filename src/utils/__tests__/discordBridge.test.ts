import { describe, it, expect } from 'vitest';
import type { DiscordBridgeConfig } from '../tauri';
import {
    canEnableDiscordBridge,
    isDiscordBridgeActive,
    normalizeDiscordBridgeConfig,
    resolveDiscordToggleAction,
} from '../discordBridge';

const baseConfig: DiscordBridgeConfig = {
    cluster_id: 1,
    enabled: false,
    bot_token: '',
    guild_id: '',
    channel_id: '',
    admin_channel_id: '',
    admin_role_ids: [],
    moderator_role_ids: [],
    game_to_discord: true,
    discord_to_game: true,
    server_list_enabled: false,
    server_list_channel_id: '',
    server_list_message_id: '',
    player_list_enabled: false,
    player_list_channel_id: '',
    player_list_message_id: '',
    show_tribe_names: true,
    show_playtime: true,
    notifications_channel_id: '',
    status_update_interval: 60,
};

describe('discordBridge helpers', () => {
    it('normalizes whitespace from credentials, channels, and role arrays', () => {
        const normalized = normalizeDiscordBridgeConfig({
            ...baseConfig,
            bot_token: '  secret-token  ',
            guild_id: ' 12345 ',
            channel_id: ' 67890 ',
            admin_channel_id: ' 999 ',
            notifications_channel_id: ' 888 ',
            admin_role_ids: [' 111 ', '', '   ', '222'],
            moderator_role_ids: [' ', '333 '],
            status_update_interval: 0,
        });

        expect(normalized.bot_token).toBe('secret-token');
        expect(normalized.guild_id).toBe('12345');
        expect(normalized.channel_id).toBe('67890');
        expect(normalized.admin_channel_id).toBe('999');
        expect(normalized.notifications_channel_id).toBe('888');
        expect(normalized.admin_role_ids).toEqual(['111', '222']);
        expect(normalized.moderator_role_ids).toEqual(['333']);
        expect(normalized.status_update_interval).toBe(60);
    });

    it('requires a non-whitespace bot token to enable the bridge', () => {
        expect(canEnableDiscordBridge({ bot_token: '' })).toBe(false);
        expect(canEnableDiscordBridge({ bot_token: '   ' })).toBe(false);
        expect(canEnableDiscordBridge({ bot_token: 'abc.123' })).toBe(true);
    });

    it('never enters a Stop Bot + missing-token deadlock', () => {
        expect(isDiscordBridgeActive({ enabled: false, bot_token: '' }, false)).toBe(false);
        expect(resolveDiscordToggleAction({ enabled: false, bot_token: '' }, false)).toBe('missing_token');

        // Stale enabled=true with empty token while stopped treats bridge as inactive
        expect(isDiscordBridgeActive({ enabled: true, bot_token: '   ' }, false)).toBe(false);
        expect(resolveDiscordToggleAction({ enabled: true, bot_token: '   ' }, false)).toBe('missing_token');

        // Running bridge can always be stopped even if token field was cleared
        expect(isDiscordBridgeActive({ enabled: true, bot_token: '' }, true)).toBe(true);
        expect(resolveDiscordToggleAction({ enabled: true, bot_token: '' }, true)).toBe('stop');

        // Configured stopped bridge starts cleanly
        expect(isDiscordBridgeActive({ enabled: false, bot_token: '  tok  ' }, false)).toBe(false);
        expect(resolveDiscordToggleAction({ enabled: false, bot_token: '  tok  ' }, false)).toBe('start');

        // Configured enabled bridge stops cleanly
        expect(isDiscordBridgeActive({ enabled: true, bot_token: 'tok' }, false)).toBe(true);
        expect(resolveDiscordToggleAction({ enabled: true, bot_token: 'tok' }, false)).toBe('stop');
    });
});
