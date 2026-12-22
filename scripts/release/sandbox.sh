#!/usr/bin/env bash
# Runs one command of the release build where it can reach the build and nothing else.
#
#   unshare -Urnmpif --kill-child bash scripts/release/sandbox.sh <root> <option>... -- <command> [argument]...
#
#     <root>        an empty folder to build the new root on
#     --ro <path>   shown at the same path, read only
#     --rw <path>   shown at the same path, writable
#     --empty <path>  an empty folder there, writable and gone afterwards; <path> must be in one that is shown
#
# The packages' code runs in the tests and in the build. `unshare -rn` took only the network from it: it read the
# maintainer's files (the release key's file, SSH keys, tokens), could change them, and could leave a process behind
# that waits for the passphrase. In here there is a new root with the system's programs, what the options name and an
# empty /tmp: no home, no sockets of an agent, no other process. release.mjs starts it in namespaces of its own
# (user, network, mounts, processes, IPC); when the command ends, every process it started ends with it.
#
# Only util-linux is needed, which has `unshare` too.
set -euo pipefail

# pivot_root is in /usr/sbin, which is not in every user's PATH. The command gets the PATH it was given.
given="$PATH"
PATH="$PATH:/usr/sbin:/sbin"
root="$1"
shift
args=()
modes=()
while [ "$1" != -- ]; do
  modes+=("${1#--}")
  args+=("$2")
  shift 2
done
shift

# Makes a mount and all below it read only, each with the flags it has: those cannot be taken off in here.
read_only() {
  local mounts target flags
  # In variables, not through a pipe: a findmnt that fails must end the step, not leave the path writable.
  mounts="$(findmnt -Rrno TARGET,VFS-OPTIONS "$1")"
  while read -r target flags; do
    flags=",$flags,"
    flags="${flags/,rw,/,}"
    flags="${flags%,}"
    # findmnt writes a space in a path as \x20.
    case "$flags," in *,ro,*) ;; *) mount -o "remount,bind,ro$flags" "$(printf '%b' "$target")" ;; esac
  done <<<"$mounts"
  mounts="$(findmnt -Rrno VFS-OPTIONS "$1")"
  if [ -z "$mounts" ] || grep -qvE '(^|,)ro(,|$)' <<<"$mounts"; then
    echo "sandbox: $1 could not be made read only" >&2
    exit 1
  fi
}

# Shows <path> in the new root: show <ro|rw|empty> <path>
show() {
  local path="$2"
  if [ "$1" = empty ]; then
    mount -t tmpfs -o mode=755,nosuid,nodev tmpfs "$root$path"
    return
  fi
  # What is there already is the file itself, seen through a folder shown before: writing would empty it.
  if [ -d "$path" ]; then mkdir -p "$root$path"; elif [ ! -e "$root$path" ]; then mkdir -p "$(dirname "$root$path")" && : >"$root$path"; fi
  mount --rbind "$path" "$root$path"
  [ "$1" = rw ] || read_only "$root$path"
}

mount --make-rprivate /
mount -t tmpfs -o mode=755,nosuid,nodev tmpfs "$root"
mkdir -p "$root"/{etc,proc,dev/shm,tmp,old}
# Before the options' paths: the work folder is usually below /tmp.
for path in /tmp /dev/shm; do mount -t tmpfs -o mode=1777,nosuid,nodev tmpfs "$root$path"; done

# The system: /usr, with /bin, /lib and the others as this system has them (links into /usr, or folders).
show ro /usr
for path in /bin /sbin /lib /lib32 /lib64 /libx32; do
  if [ -L "$path" ]; then ln -s "$(readlink "$path")" "$root$path"; elif [ -d "$path" ]; then show ro "$path"; fi
done
for path in /etc/passwd /etc/group /etc/nsswitch.conf /etc/ld.so.cache /etc/alternatives; do
  if [ -e "$path" ]; then show ro "$path"; fi
done
for path in null zero full random urandom; do
  : >"$root/dev/$path"
  mount --bind "/dev/$path" "$root/dev/$path"
done
ln -s /proc/self/fd "$root/dev/fd"
for n in 0:stdin 1:stdout 2:stderr; do ln -s "/proc/self/fd/${n%%:*}" "$root/dev/${n#*:}"; done
mount -t proc -o nosuid,nodev,noexec proc "$root/proc"

for i in "${!args[@]}"; do show "${modes[$i]}" "${args[$i]}"; done

# The old root goes away whole. Then no capability is left to mount, or to look for it.
cwd="$PWD"
cd "$root"
pivot_root . old
cd /
umount -l /old
rmdir /old
mount -o remount,bind,ro,nosuid,nodev /
cd "$cwd"
setpriv="$(command -v setpriv)"
PATH="$given"
# The first process of a namespace gets no signal that it has no handler for: a shell stays there, so that Ctrl-C ends
# the step. The kernel ends every other process with it.
exec "$setpriv" --no-new-privs --bounding-set=-all --inh-caps=-all -- \
  bash -c 'trap "exit 130" INT TERM HUP; "$@" & wait "$!"' sandbox "$@"
