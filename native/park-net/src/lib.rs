mod connect;
pub mod chat;
mod jar;
mod model;
mod policy;
mod read_scope;
mod session;
mod transport;
mod web_player;
pub use policy::{authorize, browser_retry_guard, public_address, retry_guard, Cooldown};
pub use read_scope::ReadScope;
pub use session::{BrowserEpoch, Purpose, Session, Sessions, SiteWindow};
pub use transport::{public_https, public_image_https, ReadBudget, Request, Response, Transport, WireResponse};
pub use web_player::{GameNavigation, WebNavigation};

pub fn is_public_suffix(host: &str) -> bool {
    psl::suffix_str(host) == Some(host)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("BLOCKED")]
    Blocked,
    #[error("FIREWALL_BLOCKED")]
    FirewallBlocked,
    #[error("CONFIRM_REQUIRED")]
    ConfirmationRequired,
    #[error("TLS")]
    Tls,
    #[error("NETWORK")]
    Network,
    #[error("CONNECTION")]
    Connection,
    #[error("DNS")]
    Dns,
    #[error("TIMEOUT")]
    Timeout,
    #[error("CANCELLED")]
    Cancelled,
    #[error("RATE_LIMITED")]
    RateLimited(Cooldown),
    #[error("LIMIT")]
    Limit,
    #[error("STORAGE")]
    Storage,
}
