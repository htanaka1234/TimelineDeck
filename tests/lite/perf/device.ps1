# Run outside Lite to separate DXGI and D3D initialization from WebView2.
Add-Type @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class DeviceProbe {
    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDevice(IntPtr adapter, int driver, IntPtr software, uint flags,
        IntPtr levels, uint count, uint sdk, out IntPtr device, out int level, out IntPtr context);
    [DllImport("dxgi.dll")]
    static extern int CreateDXGIFactory1(ref Guid iid, out IntPtr factory);

    public static void Run(int driver) {
        using (var process = Process.GetCurrentProcess()) {
            var iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");
            IntPtr device, context = IntPtr.Zero;
            var kernel = process.PrivilegedProcessorTime;
            var timer = Stopwatch.StartNew();
            int hr = driver == 0 ? CreateDXGIFactory1(ref iid, out device)
                : D3D11CreateDevice(IntPtr.Zero, driver, IntPtr.Zero, 0, IntPtr.Zero, 0, 7,
                    out device, out int level, out context);
            timer.Stop();
            var elapsed = process.PrivilegedProcessorTime - kernel;
            if (context != IntPtr.Zero) Marshal.Release(context);
            if (device != IntPtr.Zero) Marshal.Release(device);
            Marshal.ThrowExceptionForHR(hr);
            string name = driver == 0 ? "DXGI" : driver == 1 ? "Hardware" : "WARP";
            Console.WriteLine($"{name} wallMs={timer.ElapsedMilliseconds} kernelMs={elapsed.TotalMilliseconds:F1}");
        }
    }
}
'@
foreach ($driver in 0, 5, 1, 1, 5, 0) { [DeviceProbe]::Run($driver) }
