; SPDX-License-Identifier: MIT
; VIDEO.COM: sets every video mode and writes what is in the adapter's registers and the BIOS's variables to VIDEO.BIN, 1024 bytes for each.
	org 100h
	mov ah,3Ch
	xor cx,cx
	mov dx,name
	int 21h
	mov [file],ax
	mov si,modes
next:	lodsw			; AL: mode, AH: what to do as well
	cmp al,0FFh
	je done
	mov [now],ax
	push si
	mov al,ah
	and al,0Fh
	cmp al,3
	ja .m
	dec al
	js .m
	mov ah,12h		; 1: 200 lines, 2: 350, 3: 400
	mov bl,30h
	int 10h
.m:	mov al,[now]
	xor ah,ah
	int 10h
	mov al,[now+1]
	shr al,4
	jz .d
	mov ah,11h		; 1: 8x14, 2: 8x8, 4: 8x16
	add al,10h
	xor bx,bx
	int 10h
.d:	call dump
	pop si
	jmp next
done:	mov ax,3
	int 10h
	mov ax,4C00h
	int 21h

dump:	push cs
	pop es
	mov di,buf
	mov cx,1024
	xor al,al
	rep stosb
	mov di,buf
	mov ax,[now]
	stosw
	mov dx,3CCh
	in al,dx
	stosb
	mov dx,3C4h
	mov cx,5
	call regs
	mov dx,3CEh
	mov cx,9
	call regs
	mov dx,3D4h
	test byte [buf+2],1
	jnz .c
	mov dl,0B4h
.c:	mov cx,25
	call regs
	mov dl,0DAh
	test byte [buf+2],1
	jnz .a
	mov dl,0BAh
.a:	mov [status],dx
	xor bl,bl
.al:	mov dx,[status]
	in al,dx
	mov dx,3C0h
	mov al,bl
	out dx,al
	inc dx
	in al,dx
	stosb
	inc bl
	cmp bl,21
	jb .al
	mov dx,[status]
	in al,dx
	mov dx,3C0h
	mov al,20h
	out dx,al
	mov di,buf+80
	push ds
	mov ax,40h
	mov ds,ax
	mov si,49h
	mov cx,1Eh
	rep movsb
	mov si,84h
	mov cx,7
	rep movsb
	pop ds
	mov di,buf+128
	mov dx,3C7h
	xor al,al
	out dx,al
	mov dl,0C9h
	mov cx,768
.p:	in al,dx
	stosb
	loop .p
	mov ah,40h
	mov bx,[file]
	mov cx,1024
	mov dx,buf
	int 21h
	ret
regs:	xor bl,bl
.l:	mov al,bl
	out dx,al
	inc dx
	in al,dx
	dec dx
	stosb
	inc bl
	loop .l
	ret
modes:	db 0,0, 1,0, 2,0, 3,0, 4,0, 5,0, 6,0, 0Dh,0, 0Eh,0, 10h,0, 11h,0, 12h,0, 13h,0, 0Fh,0, 7,0, 3,20h, 3,2, 3,22h, 3,3, 0FFh,0
name	db 'VIDEO.BIN',0
file	dw 0
now	dw 0
status	dw 0
buf:
