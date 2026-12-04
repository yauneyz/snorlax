//! Pairing crypto for the desktop daemons. Hashing/verification is single-sourced in
//! `talysman_engine::pairing` (Android uses the same code through uniffi); this module adds the
//! randomness the pure engine deliberately does not own.

use rand::RngCore;

pub use talysman_engine::pairing::{hash_secret_with_salt, verify_secret, SaltedHash, SALT_BYTES, SECRET_BYTES};

pub fn generate_secret() -> Vec<u8> {
    let mut buf = vec![0u8; SECRET_BYTES];
    rand::thread_rng().fill_bytes(&mut buf);
    buf
}

fn random_salt() -> Vec<u8> {
    let mut buf = vec![0u8; SALT_BYTES];
    rand::thread_rng().fill_bytes(&mut buf);
    buf
}

pub fn hash_secret(secret: &[u8]) -> SaltedHash {
    hash_secret_with_salt(secret, &random_salt())
}

/// The secret to pair a key-file drive with. A drive that already carries a well-formed key file
/// keeps it, so one drive can be paired to several devices: rewriting it would silently unpair the
/// drive everywhere else. Returns the secret and whether it still has to be written to the drive.
pub fn drive_secret(existing: Option<Vec<u8>>) -> (Vec<u8>, bool) {
    match existing {
        Some(secret) if secret.len() == SECRET_BYTES => (secret, false),
        _ => (generate_secret(), true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_secret_reuses_an_existing_key_file() {
        let existing = generate_secret();
        let (secret, needs_write) = drive_secret(Some(existing.clone()));
        assert_eq!(secret, existing);
        assert!(!needs_write);
    }

    #[test]
    fn drive_secret_replaces_a_missing_or_malformed_key_file() {
        for existing in [None, Some(vec![]), Some(vec![7u8; SECRET_BYTES - 1])] {
            let (secret, needs_write) = drive_secret(existing);
            assert_eq!(secret.len(), SECRET_BYTES);
            assert!(needs_write);
        }
    }
}
