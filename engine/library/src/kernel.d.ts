declare module "rekernel-kernel" { export const id: string; export const file: URL }
declare module "rekernel-kernel/id" { export const id: string }
declare module "*.wasm" { const module: WebAssembly.Module; export default module }
