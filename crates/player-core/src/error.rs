use thiserror::Error;

/// Errors returned by `zoet-player-core`.
#[derive(Debug, Error)]
pub enum PlayerError {
    #[error("failed to create libmpv context")]
    CreateFailed,
    #[error("libmpv error ({code}): {message}")]
    Mpv { code: i32, message: String },
    #[error("invalid argument: {0}")]
    InvalidArgument(String),
    #[error("invalid native window handle for wid embedding")]
    InvalidWindowHandle,
    #[error("player engine has already been shut down")]
    Shutdown,
}

pub type Result<T> = std::result::Result<T, PlayerError>;
