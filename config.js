/**
 * Optional public collaboration configuration.
 *
 * Leave these values blank for the zero-cost, local-live workspace. Supabase's
 * publishable/anon key is designed for browser use; never place a service-role
 * key or a sports-data provider secret in this file.
 */
window.SOLYVRA_CONFIG = Object.assign({
    supabaseUrl: '',
    supabasePublishableKey: '',
    workspaceSlug: 'northstar-project'
}, window.SOLYVRA_CONFIG || window.SCORVIA_CONFIG || {});
