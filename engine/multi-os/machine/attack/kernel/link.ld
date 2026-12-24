SECTIONS { . = 0x40200000; .text : { *(.text.start) *(.text*) } . = ALIGN(4096); .snip : { *(.snip) } .rodata : { *(.rodata*) } .data : { *(.data*) *(.got*) }
 . = ALIGN(4096); .bss (NOLOAD) : { __bss_start = .; *(.bss*) *(COMMON) . = ALIGN(65536); . += 0x20000; stack_top = .; __bss_end = .; } /DISCARD/ : { *(.eh_frame*) *(.note*) *(.comment*) } }
