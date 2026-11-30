//! Bitbucket Cloud infrastructure: HTTP client, auth, pagination, error codes and parsing.
//! Separate from `openproject/`; services reach Bitbucket only through this module.

pub(crate) mod client;
pub(crate) mod parse;
