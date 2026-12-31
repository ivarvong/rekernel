; SPDX-License-Identifier: MIT
; KEYS.COM: notes what INT 16h gives for each key, until Escape: function 10h, then 0, a line for each. KEYS.BIN.
	org 100h
	mov di,buf
.w:	mov ah,11h
	int 16h
	jz .w
	mov bx,ax
	mov ah,1		; as a program sees it that doesn't know the larger keyboard. That one takes keys out that it doesn't show.
	int 16h
	mov cx,ax
	jnz .s
	mov cx,0EEEEh
.s:	mov ah,11h
	int 16h
	jz .t
	mov ah,10h
	int 16h
.t:	mov ax,bx
	stosw
	mov ax,cx
	stosw
	mov ah,12h
	int 16h
	stosw
	cmp bx,011Bh
	jne .w
	mov ah,3Ch
	xor cx,cx
	mov dx,name
	int 21h
	mov bx,ax
	mov cx,di
	mov dx,buf
	sub cx,dx
	mov ah,40h
	int 21h
	mov ax,4C00h
	int 21h
name	db 'KEYS.BIN',0
buf:
