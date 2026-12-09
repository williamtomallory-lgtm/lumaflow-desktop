"""Host entry point for the isolated CPython WebAssembly interpreter."""
from pathlib import Path
import sys

runtime = Path(__file__).resolve().parent.parent / 'runtime' / 'code-sandbox'
sys.path.insert(0, str(runtime / 'engine'))
import wasmtime

config = wasmtime.Config()
config.consume_fuel = True
engine = wasmtime.Engine(config)
store = wasmtime.Store(engine)
store.set_limits(memory_size=96 * 1024 * 1024, instances=1, memories=1, tables=1)
store.set_fuel(700_000_000)
wasi = wasmtime.WasiConfig()
wasi.argv = ['python', '-B', '-I', '-']
wasi.env = []
wasi.inherit_stdin()
wasi.inherit_stdout()
wasi.inherit_stderr()
wasi.preopen_dir(str(runtime / 'cpython' / 'lib'), '/lib', fs_mutable=False)
store.set_wasi(wasi)
linker = wasmtime.Linker(engine)
linker.define_wasi()
module = wasmtime.Module.from_file(engine, str(runtime / 'cpython' / 'python.wasm'))
try:
    command = linker.instantiate(store, module).exports(store)['_start']
    command(store)
except wasmtime.ExitTrap as error:
    sys.exit(error.code)
except wasmtime.Trap as error:
    if 'fuel' in str(error).lower():
        print('运行超过计算量限制，已停止。', file=sys.stderr)
    else:
        print('虚拟环境停止了本次运行。', file=sys.stderr)
    sys.exit(1)
