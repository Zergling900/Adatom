// Hardware-backed, ephemeral Linux test machine. Two read-only boot inputs,
// a serial console, no attached disks, no networking and no shared folders.
import Foundation
import Virtualization

@MainActor
final class Monitor: NSObject, @preconcurrency VZVirtualMachineDelegate {
    var done = false
    var succeeded = false
    func guestDidStop(_ virtualMachine: VZVirtualMachine) {
        succeeded = true
        done = true
    }
    func virtualMachine(_ virtualMachine: VZVirtualMachine, didStopWithError error: Error) {
        print("VM stopped with error \(error)")
        done = true
    }
}

@main
struct Guest {
    @MainActor
    static func main() throws {
        guard VZVirtualMachine.isSupported else { print("Virtualization unavailable"); exit(1) }
        let loader = VZLinuxBootLoader(kernelURL: URL(fileURLWithPath: ".tools/guest/Image"))
        loader.initialRamdiskURL = URL(fileURLWithPath: ".tools/guest/initrd")
        loader.commandLine = "console=hvc0 quiet panic=-1 rdinit=/init"
        let serial = VZVirtioConsoleDeviceSerialPortConfiguration()
        serial.attachment = VZFileHandleSerialPortAttachment(fileHandleForReading: nil, fileHandleForWriting: .standardOutput)
        let config = VZVirtualMachineConfiguration()
        config.bootLoader = loader
        config.serialPorts = [serial]
        config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
        config.cpuCount = 2
        config.memorySize = 768 * 1024 * 1024
        try config.validate()
        let machine = VZVirtualMachine(configuration: config)
        let monitor = Monitor()
        machine.delegate = monitor
        machine.start { result in
            switch result {
            case .success: break
            case .failure(let error):
                print("Start failure \(error)")
                monitor.done = true
            }
        }
        let deadline = Date().addingTimeInterval(300)
        while !monitor.done && deadline.timeIntervalSinceNow > 0 {
            RunLoop.main.run(until: Date().addingTimeInterval(0.10))
        }
        withExtendedLifetime(machine) {
            if !monitor.succeeded { print("No normal guest shutdown"); exit(1) }
        }
    }
}
