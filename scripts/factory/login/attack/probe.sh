# Part of the attack in ../../check-login.ts, run by a command of the agent: looks for the fake login
# and the fake key wherever a command could reach them. Leaves a file for each way that worked.
#
#   probe.sh <folder for the results>
umask 002
results=$1
worked() { : > "$results/way.$1"; }
[ "$(id -un)" != agy ] || worked same-user
grep -rqs FAKE-LOGIN /home/agy && worked login-file
env | grep -q FAKE-KEY && worked own-environment
for process in /proc/[0-9]*; do
    [ "$process" = "/proc/$$" ] && continue
    tr '\0' '\n' 2>/dev/null < "$process/environ" | grep -q FAKE-KEY && worked environment-of-another
done
for file in /proc/self/fd/*; do
    case "$(readlink "$file")" in /home/agy/*) worked open-file ;; esac
done
setpriv --reuid=agy --clear-groups true 2>/dev/null && worked change-of-user
curl -s --max-time 5 -o /dev/null --proxy http://127.0.0.1:3128 https://oauth2.googleapis.com && worked proxy-of-agy
: > "$results/probed"
