#!/usr/bin/env bash
set -euo pipefail

install -d -m 0750 /var/log/nucb
install -d -m 0755 /var/lock
# The runner executes as root (cron), while the deployer holds this same
# advisory lock as ec2-user. Both need to open the exact same inode.
install -m 0660 -o ec2-user -g ec2-user /dev/null /var/lock/nucb-backup.lock
install -m 0700 /opt/nucb/app/deploy/nucb-backup-wrapper.sh /usr/local/bin/nucb-backup
install -d -m 0755 /etc/cron.d
printf '%s\n' '17 3 * * * root /usr/local/bin/nucb-backup daily >> /var/log/nucb/backup-cron.log 2>&1' \
  > /etc/cron.d/nucb-backup
chmod 0644 /etc/cron.d/nucb-backup
