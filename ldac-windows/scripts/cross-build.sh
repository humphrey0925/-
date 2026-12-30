#!/bin/sh
# Builds and tests everything on Linux, for CI. Needs: rustup targets x86_64-pc-windows-msvc and
# x86_64-pc-windows-gnu, clang, lld, mingw-w64, wine, curl, unzip, python3.
set -eu
cd "$(dirname "$0")/.."
version=10.0.26100.6584

if [ ! -e .wdk/c ]; then
    mkdir -p .wdk/tmp
    for id in microsoft.windows.wdk.x64 microsoft.windows.sdk.cpp; do
        curl -fsS -o .wdk/tmp/$id.zip \
            "https://api.nuget.org/v3-flatcontainer/$id/$version/$id.$version.nupkg"
        unzip -qo .wdk/tmp/$id.zip 'c/Include/*' -d .wdk/tmp
    done
    unzip -qo .wdk/tmp/microsoft.windows.wdk.x64.zip 'c/Lib/*' -d .wdk/tmp
    python3 -I scripts/fix-include-case.py .wdk/tmp/c/Include
    mv .wdk/tmp/c .wdk/c
    rm -r .wdk/tmp
fi

export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="${LLD_LINK:-lld-link}"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUNNER="${WINE:-wine}"
export WINEDEBUG="${WINEDEBUG:--all}"

cargo test --target x86_64-pc-windows-gnu
cargo build --release --target x86_64-pc-windows-gnu
(cd driver && cargo test --target x86_64-pc-windows-gnu && cargo build --release)

mkdir -p dist
cp driver/target/x86_64-pc-windows-msvc/release/ldacbth.dll dist/ldacbth.sys
cp driver/target/x86_64-pc-windows-msvc/release/ldacbth.pdb driver/ldacbth.inf dist/
cp target/x86_64-pc-windows-gnu/release/ldac-cli.exe dist/
echo "Unsigned build in dist/. Sign it on Windows with scripts/build.ps1 -SkipCompile."
