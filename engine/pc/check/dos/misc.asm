; SPDX-License-Identifier: MIT
; MISC.COM: what the BIOS says about the computer, to MISC.BIN: AX BX CX DX ES DI flags after each call.
	org 100h
	mov si,calls
	mov di,buf
.n:	lodsw
	cmp ax,0FFFFh
	je .e
	mov bp,ax
	lodsb
	mov [.i+1],al
	lodsw
	mov dx,ax
	mov ax,bp
	push si
	push di
	xor bx,bx
	xor cx,cx
	xor di,di
	mov es,di
	stc
.i:	int 0
	mov [t+8],es
	mov [t+10],di
	pop di
	mov [t],ax
	mov [t+2],bx
	mov [t+4],cx
	mov [t+6],dx
	pushf
	pop ax
	and ax,41h
	mov [t+12],ax
	push cs
	pop es
	mov si,t
	mov cx,7
	rep movsw
	pop si
	jmp .n
.e:	mov ah,3Ch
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
calls:	dw 0
	db 11h
	dw 0
	dw 0
	db 12h
	dw 0
	dw 0800h
	db 13h
	dw 0
	dw 0800h
	db 13h
	dw 80h
	dw 0800h
	db 13h
	dw 81h
	dw 1500h
	db 13h
	dw 0
	dw 1500h
	db 13h
	dw 80h
	dw 1500h
	db 13h
	dw 81h
	dw 0201h	; sector 0: an error
	db 13h
	dw 0
	dw 0400h	; the date, below 0040:0070
	db 1Ah
	dw 0
	dw 0100h	; no key
	db 16h
	dw 0
	dw 0200h
	db 16h
	dw 0
	dw 0C000h
	db 15h
	dw 0
	dw 0D800h
	db 15h
	dw 0
	dw 0F00h
	db 10h
	dw 0
	dw 1A00h
	db 10h
	dw 0
	dw 0FFFFh
name	db 'MISC.BIN',0
t	times 7 dw 0
buf:
