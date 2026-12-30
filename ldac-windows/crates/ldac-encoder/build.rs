fn main() {
    println!("cargo:rerun-if-changed=libldac");
    cc::Build::new()
        .files(["libldac/src/ldaclib.c", "libldac/src/ldacBT.c", "libldac/abr/src/ldacBT_abr.c"])
        .includes(["libldac/inc", "libldac/src", "libldac/abr/inc"])
        .opt_level(2)
        .warnings(false)
        .compile("ldac");
    if std::env::var("CARGO_CFG_UNIX").is_ok() {
        println!("cargo:rustc-link-lib=m");
    }
}
