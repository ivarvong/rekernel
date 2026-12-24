SECTIONS { . = 0x40200000; .text : { *(.text.start) *(.text*) } .rodata : { *(.rodata*) } . = ALIGN(64); .data : { *(.data*) *(.bss*) } }
