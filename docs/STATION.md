# 可选的归档主机

主机可使用 Linux x86-64、Linux ARM64 或运行命令行程序的 Mac。需要本地归档盘，另备已由同步客户端落地的交换目录。桌面使用不依赖归档主机。以下命令每次只运行一轮，不会注册服务或配置计划任务。

主机可以在交互终端使用 `adatom-library` 创建和核对单文件备份。请将备份与交换目录分开保管。见[备份与换机指南](PORTABLE_BACKUP.md)。

## 配对

1. 在第一台终端创建专用交换目录并手动同步，确认主机已得到 `Adatom-v1/library.sealed` 及变更文件。
2. 在主机核对资料盘实际挂载位置、写权限和容量。第一次使用时，在资料盘根目录新建唯一卷标文件。不要在未挂载的空挂载点创建它。
3. 通过标准输入传入已经保存的配对密钥。不要把密钥写进命令历史、配置文件或脚本。

以下示例在 Bash 下使用。`ROOT` 指向已挂载的资料盘，`EXCHANGE` 指向包含 `Adatom-v1` 的父目录。先按实际位置调整变量。Linux 上用 `mountpoint` 检查挂载；在 macOS 上请先用 `diskutil info` 核对该卷。

```bash
ROOT=/mnt/literature
EXCHANGE=/srv/synced/research
mountpoint -q "$ROOT" || exit 1
umask 077
test -s "$ROOT/.adatom-volume" || (set -C; cat /proc/sys/kernel/random/uuid > "$ROOT/.adatom-volume")
read -rs -p "配对密钥 " adatom_key
printf '\n'
printf '%s\n' "$adatom_key" | ./adatom-station pair "$ROOT" "$EXCHANGE"
unset adatom_key
./adatom-station status "$ROOT"
```

卷标内容包含换行，配对后不要修改。归档库为 `ROOT/station-library`。卷标检查可以发现普通挂载错误与错误卷，不能鉴别恶意复制的卷标。配对只建立本机关系和首轮同步，尚未批准任何文献源。

## 日常运行

```bash
./adatom-station status "$ROOT"
./adatom-station run "$ROOT"
./adatom-library audit "$ROOT/station-library"
./adatom-station backup "$ROOT" /mnt/separate-backups
```

- `status` 在终端显示订阅的完整筛选条件与当前修订号。请勿将输出写入公开日志。
- `approve ROOT REV` 仅允许本机执行这一个订阅版本，`disable ROOT REV` 撤销。把 REV 替换为 status 中核对过的修订号。订阅内容变化后须再次批准。
- `run` 检查卷身份、空间与写权限，拉取修订、估算待归档附件大小、固定文件、采集获批的到期来源、再次同步。保留 16 MiB 的余量。缺片、挂载异常或来源错误会报告，保留已有状态供下次继续。
- `backup` 在用户指定的目录创建独立**明文**快照。先确认目标确实是另一块可信的已挂载介质。`adatom-library restore BACKUP EMPTY_PATH` 可在不存在的全新路径还原。请先用 `audit` 核对恢复副本。
- 归档主机不负责 OCR、自动摘要或向量重算。主机与桌面使用相同的[目录协议](SYNC_PROTOCOL.md)，没有独立服务器端口，也不包含网盘同步客户端。
