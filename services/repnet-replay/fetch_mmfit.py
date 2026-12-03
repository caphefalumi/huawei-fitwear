"""Fetch the MM-Fit smartwatch arrays and labels without downloading the whole 1.7 GB zip.

usage: python fetch_mmfit.py <out_dir>

Reads the zip over HTTP range requests (about 0.6 GB) and keeps only the wXX_sw_{l,r}_{acc,gyr}.npy
and wXX_labels.csv files. MM-Fit: https://github.com/ymcdonald/MM-Fit (data mirror below).
"""

import io
import os
import re
import sys
import urllib.request
import zipfile

URL = "https://s3.eu-west-2.amazonaws.com/vradu.uk/mm-fit.zip"


class RangeReader(io.RawIOBase):
    """File-like view of a remote file, read with HTTP range requests."""

    def __init__(self, url):
        self.url = url
        self.pos = 0
        head = urllib.request.urlopen(urllib.request.Request(url, method="HEAD"))
        self.size = int(head.headers["Content-Length"])

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        if whence == 0:
            self.pos = offset
        elif whence == 1:
            self.pos += offset
        else:
            self.pos = self.size + offset
        return self.pos

    def readinto(self, buffer):
        if self.pos >= self.size:
            return 0
        end = min(self.pos + len(buffer), self.size) - 1
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={self.pos}-{end}"})
        data = urllib.request.urlopen(request, timeout=120).read()
        buffer[: len(data)] = data
        self.pos += len(data)
        return len(data)


def main():
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)
    archive = zipfile.ZipFile(io.BufferedReader(RangeReader(URL), 4 << 20))
    wanted = [
        name
        for name in archive.namelist()
        if re.search(r"w\d\d_sw_[lr]_(acc|gyr)\.npy$|w\d\d_labels\.csv$", name)
    ]
    print(len(wanted), "files")
    for name in wanted:
        with open(os.path.join(out_dir, os.path.basename(name)), "wb") as f:
            f.write(archive.read(name))
    print("done")


if __name__ == "__main__":
    main()
