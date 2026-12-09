"""No-follow metadata stamps for verified reads on NTFS and POSIX."""

from __future__ import annotations

import os
import stat
from typing import NamedTuple


class FileStamp(NamedTuple):
    is_directory: bool
    attributes: int
    size: int
    write_time: int
    change_time: int
    volume: int
    index: int


if os.name == "nt":
    import ctypes as ct
    from ctypes import wintypes as wt

    class _FileBasicInfo(ct.Structure):
        _fields_ = [
            ("creation", ct.c_int64),
            ("access", ct.c_int64),
            ("write", ct.c_int64),
            ("change", ct.c_int64),
            ("attributes", wt.DWORD),
        ]

    class _ByHandleFileInformation(ct.Structure):
        _fields_ = [
            ("attributes", wt.DWORD),
            ("times", wt.FILETIME * 3),
            ("volume", wt.DWORD),
            ("size_high", wt.DWORD),
            ("size_low", wt.DWORD),
            ("links", wt.DWORD),
            ("index_high", wt.DWORD),
            ("index_low", wt.DWORD),
        ]

    _kernel = ct.WinDLL("kernel32")
    _open = _kernel.CreateFileW
    _open.argtypes = [
        wt.LPCWSTR,
        wt.DWORD,
        wt.DWORD,
        wt.LPVOID,
        wt.DWORD,
        wt.DWORD,
        wt.HANDLE,
    ]
    _open.restype = wt.HANDLE
    _basic = _kernel.GetFileInformationByHandleEx
    _basic.argtypes = [wt.HANDLE, ct.c_int, ct.POINTER(_FileBasicInfo), wt.DWORD]
    _info = _kernel.GetFileInformationByHandle
    _info.argtypes = [wt.HANDLE, ct.POINTER(_ByHandleFileInformation)]
    _close = _kernel.CloseHandle
    _close.argtypes = [wt.HANDLE]

    _FILE_READ_ATTRIBUTES = 0x80
    _SHARE_READ_WRITE_DELETE = 7
    _OPEN_EXISTING = 3
    _OPEN_REPARSE_POINT = 0x00200000
    _BACKUP_SEMANTICS = 0x02000000  # Also open directories.
    _INVALID_HANDLE = wt.HANDLE(-1).value

    def file_stamp(path) -> FileStamp | None:
        handle = _open(
            os.fspath(path),
            _FILE_READ_ATTRIBUTES,
            _SHARE_READ_WRITE_DELETE,
            None,
            _OPEN_EXISTING,
            _OPEN_REPARSE_POINT | _BACKUP_SEMANTICS,
            None,
        )
        if handle == _INVALID_HANDLE:
            return None
        try:
            basic = _FileBasicInfo()
            if not _basic(
                handle, 0, ct.byref(basic), ct.sizeof(basic)
            ):  # FileBasicInfo
                return None
            if not basic.change or basic.attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                return None
            info = _ByHandleFileInformation()
            if not _info(handle, ct.byref(info)):
                return None
            index = info.index_high << 32 | info.index_low
            if not index:
                return None
            return FileStamp(
                bool(basic.attributes & stat.FILE_ATTRIBUTE_DIRECTORY),
                basic.attributes,
                info.size_high << 32 | info.size_low,
                basic.write,
                basic.change,
                info.volume,
                index,
            )
        finally:
            _close(handle)

else:

    def file_stamp(path) -> FileStamp | None:
        try:
            info = os.lstat(path)
        except OSError:
            return None
        directory = stat.S_ISDIR(info.st_mode)
        if not (directory or stat.S_ISREG(info.st_mode)):
            return None
        return FileStamp(
            directory,
            info.st_mode,
            info.st_size,
            info.st_mtime_ns,
            info.st_ctime_ns,
            info.st_dev,
            info.st_ino,
        )
