//! `sqlx::migrate!` embeds `migrations/` at compile time; without this a new
//! migration file would not rebuild the crate, and the binary would refuse a
//! database migrated past what it embeds.
fn main() {
    println!("cargo:rerun-if-changed=migrations");
}
