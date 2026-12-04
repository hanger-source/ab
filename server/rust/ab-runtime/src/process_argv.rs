//! Read macOS argv without reconstructing argument boundaries from `ps` text.
use std::io;

#[cfg(target_os = "macos")]
pub fn read(pid: libc::pid_t) -> io::Result<Vec<String>> {
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    let mut size = 0;
    // SAFETY: sysctl receives a valid MIB and an output length pointer.
    if unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            3,
            std::ptr::null_mut(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    } != 0
    {
        return Err(io::Error::last_os_error());
    }
    let mut bytes = vec![0u8; size];
    // SAFETY: the writable buffer has the capacity returned by the first call.
    if unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            3,
            bytes.as_mut_ptr().cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    } != 0
    {
        return Err(io::Error::last_os_error());
    }
    bytes.truncate(size);
    let invalid = || {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid KERN_PROCARGS2 response",
        )
    };
    let count = i32::from_ne_bytes(bytes.get(..4).ok_or_else(invalid)?.try_into().unwrap());
    if count <= 0 {
        return Err(invalid());
    }
    // The executable path is followed by NUL padding, then exactly argc strings.
    // Stop at argc: the remaining bytes contain the environment, which is private.
    let mut offset = 4 + bytes[4..]
        .iter()
        .position(|byte| *byte == 0)
        .ok_or_else(invalid)?;
    while bytes.get(offset) == Some(&0) {
        offset += 1;
    }
    let mut argv = Vec::new();
    for _ in 0..count {
        let rest = bytes.get(offset..).ok_or_else(invalid)?;
        let length = rest
            .iter()
            .position(|byte| *byte == 0)
            .ok_or_else(invalid)?;
        argv.push(
            std::str::from_utf8(&rest[..length])
                .map_err(|_| invalid())?
                .to_owned(),
        );
        offset += length + 1;
    }
    Ok(argv)
}

#[cfg(not(target_os = "macos"))]
pub fn read(_pid: libc::pid_t) -> io::Result<Vec<String>> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "process argv inspection requires macOS",
    ))
}
