// SPDX-License-Identifier: GPL-2.0
// Where this kernel keeps what a host that looks from outside wants to know. Compiled to assembly with the kernel's own configuration, never linked.
#include <linux/kbuild.h>
#include <linux/sched.h>
#include <linux/mm_types.h>
#include <linux/fs.h>
#include <linux/fs_struct.h>
#include <linux/dcache.h>
#include <linux/maple_tree.h>
#include "mount.h"
int main(void) {
	OFFSET(task.pid, task_struct, pid); OFFSET(task.tgid, task_struct, tgid); OFFSET(task.comm, task_struct, comm); OFFSET(task.parent, task_struct, real_parent); OFFSET(task.mm, task_struct, mm); OFFSET(task.fs, task_struct, fs); OFFSET(task.stack, task_struct, stack);
	OFFSET(mm.exe, mm_struct, exe_file); OFFSET(file.mnt, file, f_path.mnt); OFFSET(file.dentry, file, f_path.dentry); OFFSET(fs.root.mnt, fs_struct, root.mnt); OFFSET(fs.root.dentry, fs_struct, root.dentry);
	OFFSET(dentry.parent, dentry, d_parent); OFFSET(dentry.name, dentry, d_name.name); OFFSET(dentry.len, dentry, d_name.len);
	OFFSET(mount.mnt, mount, mnt); OFFSET(mount.parent, mount, mnt_parent); OFFSET(mount.mountpoint, mount, mnt_mountpoint); OFFSET(vfsmount.root, vfsmount, mnt_root);
	OFFSET(task.files, task_struct, files); OFFSET(mm.tree, mm_struct, mm_mt.ma_root); OFFSET(mm.vdso, mm_struct, context.vdso); OFFSET(vma.start, vm_area_struct, vm_start); OFFSET(vma.end, vm_area_struct, vm_end); OFFSET(vma.file, vm_area_struct, vm_file); OFFSET(vma.pgoff, vm_area_struct, vm_pgoff);
	OFFSET(leaf.pivot, maple_range_64, pivot); OFFSET(leaf.slot, maple_range_64, slot); OFFSET(node.pivot, maple_arange_64, pivot); OFFSET(node.slot, maple_arange_64, slot); DEFINE(leaf.slots, MAPLE_RANGE64_SLOTS); DEFINE(node.slots, MAPLE_ARANGE64_SLOTS); DEFINE(node.leaf, maple_leaf_64); DEFINE(node.range, maple_range_64); DEFINE(node.arange, maple_arange_64);
	DEFINE(thread.size, THREAD_SIZE); DEFINE(regs.size, sizeof(struct pt_regs));
	return 0;
}
