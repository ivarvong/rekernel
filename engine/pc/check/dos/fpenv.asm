; SPDX-License-Identifier: MIT
; FPENV.COM: how the coprocessor saves itself in real mode, and how an error reaches the program: IRQ 13, INT 75h, INT 2. FPENV.BIN.
	org 100h
	mov ax,2502h
	mov dx,nmi
	int 21h
	mov di,buf
	mov cx,2048
	xor al,al
	push di
	rep stosb
	pop di
	fninit
	fnstcw [di]
	fnstsw [di+2]
	fld1
	fldpi
	fadd st1,st0
	fld qword [num]
	fnstenv [di+4]		; 16 bits
	fnstenv [di+18]
	o32 fnstenv [di+32]
	fldcw [ctrl]
	mov bx,buf
	fmul dword [bx+num2-buf]
	fsave [di+64]
	frstor [di+64]
	o32 fsave [di+160]
	o32 frstor [di+160]
	fstp tword [di+270]
	fbld [dec10]
	fbstp [di+280]
	fild dword [whole]
	fistp word [di+290]	; too large
	fnstsw [di+292]
	fnclex
	fldcw [unmask]		; division by zero isn't masked now
	fldz
	fld1
	fdiv st0,st1
	fwait
	nop
	nop
	nop
	mov ax,[hits]
	mov [di+300],ax
	mov ax,[saw]
	mov [di+302],ax
	fnclex
	fninit
	mov ah,3Ch
	xor cx,cx
	mov dx,name
	int 21h
	mov bx,ax
	mov ah,40h
	mov cx,2048
	mov dx,buf
	int 21h
	mov ax,4C00h
	int 21h
nmi:	cs inc word [hits]
	cs fnstsw [saw]
	fnclex
	iret
name	db 'FPENV.BIN',0
hits	dw 0
saw	dw 0
ctrl	dw 0E7Fh
unmask	dw 37Bh
num	dq 2.71828182845904523
num2	dd 1.5
whole	dd 123456789
dec10	db 78h,56h,34h,12h,90h,78h,56h,34h,12h,80h
buf:
