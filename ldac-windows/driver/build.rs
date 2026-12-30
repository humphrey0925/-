//! Generates bindings from the WDK headers (microsoft/windows-drivers-rs does not cover
//! `bthddi.h`) and passes the linker what a KMDF driver needs.

use std::path::{Path, PathBuf};
use std::{env, fs};

/// Oldest KMDF this driver runs on: 1.31 ships with Windows 10 version 2004.
/// Keep `KmdfLibraryVersion` in `ldacbth.inf` in step.
const KMDF: (&str, &str) = ("1", "31");

fn main() {
    println!("cargo:rerun-if-changed=wrapper.h");
    println!("cargo:rerun-if-env-changed=WDK_ROOT");

    let root = env::var_os("WDK_ROOT").map(PathBuf::from).unwrap_or_else(|| {
        Path::new(&env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../.wdk/c")
    });
    let include = newest_version(&root.join("Include"), "km/ntddk.h");
    let lib = newest_version(&root.join("Lib"), "km/x64/ntoskrnl.lib");
    let kmdf = format!("{}.{}", KMDF.0, KMDF.1);
    let includes = [
        include.join("km/crt"),
        include.join("km"),
        include.join("shared"),
        root.join("Include/wdf/kmdf").join(&kmdf),
    ];

    bindgen::builder()
        .header("wrapper.h")
        .use_core()
        .layout_tests(true)
        .generate_comments(false)
        .derive_debug(false)
        .default_enum_style(bindgen::EnumVariation::ModuleConsts)
        .clang_args([
            "--target=x86_64-pc-windows-msvc",
            "-fms-compatibility",
            "-fms-extensions",
            "-fms-compatibility-version=19.40",
            "-Wno-everything",
            "-D_AMD64_",
            "-DAMD64",
            "-D_WIN64",
            "-D_WIN32_WINNT=0x0A00",
            "-DWINVER=0x0A00",
            "-DNTDDI_VERSION=0x0A000008",
        ])
        .clang_arg(format!("-DKMDF_VERSION_MAJOR={}", KMDF.0))
        .clang_arg(format!("-DKMDF_VERSION_MINOR={}", KMDF.1))
        .clang_args(includes.iter().map(|p| format!("-I{}", p.display())))
        .allowlist_type("_BRB|_BRB_.*|_?BTH_PROFILE_DRIVER_INTERFACE|_?BTH_DEVICE_INFO|_?EX_RUNDOWN_REF")
        .allowlist_type("_?WDFFUNCENUM|PFN_WDF.*|_?WDF_.*")
        .allowlist_type("_DRIVER_OBJECT")
        .allowlist_function("Ex(Initialize|ReInitialize|Acquire|Release|WaitFor)Rundown.*")
        .allowlist_function("KeBugCheckEx|KeDelayExecutionThread")
        .allowlist_var("WdfFunctions.*|WdfDriverGlobals")
        .allowlist_var("CF_.*|CFG_.*|CALLBACK_.*|ACL_.*|L2CAP_.*|BTHDDI_PROFILE.*")
        .raw_line(format!("pub const KMDF_MINOR: u32 = {};", KMDF.1))
        .generate()
        .expect("bindgen failed; is LLVM installed and WDK_ROOT correct?")
        .write_to_file(Path::new(&env::var_os("OUT_DIR").unwrap()).join("bindings.rs"))
        .unwrap();

    // Everything goes to the cdylib only, so that `cargo test` can link against the mocks instead.
    let link = |arg: String| println!("cargo:rustc-cdylib-link-arg={arg}");
    link(format!("/LIBPATH:{}", lib.join("km/x64").display()));
    link(format!("/LIBPATH:{}", root.join("Lib/wdf/kmdf/x64").join(&kmdf).display()));
    for name in ["ntoskrnl", "hal", "bufferoverflowfastfailk", "wdfdriverentry", "wdfldr"] {
        link(format!("{name}.lib"));
    }
    for arg in [
        "/DRIVER",
        "/NODEFAULTLIB",
        "/SUBSYSTEM:NATIVE,10.00",
        "/ENTRY:FxDriverEntry",
        "/NXCOMPAT",
        "/DYNAMICBASE",
        "/MANIFEST:NO",
        "/RELEASE", // the kernel refuses images without a valid checksum
        "/OPT:REF,ICF",
    ] {
        link(arg.into());
    }
}

/// Newest `10.0.x.0` directory under `dir` that contains `probe`.
fn newest_version(dir: &Path, probe: &str) -> PathBuf {
    let numeric = |p: &PathBuf| -> Vec<u32> {
        let name = p.file_name().unwrap_or_default().to_string_lossy();
        name.split('.').filter_map(|n| n.parse().ok()).collect()
    };
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.join(probe).is_file())
        .max_by_key(numeric)
        .unwrap_or_else(|| {
            panic!("no WDK under {} (run scripts/fetch-wdk first, or set WDK_ROOT)", dir.display())
        })
}
