import CoreBluetooth
import Foundation

// Discover GATT metadata only. No characteristic reads, subscriptions or writes.
final class PixraDiscovery: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private var central: CBCentralManager!
    private var printer: CBPeripheral?
    private var pendingServices = Set<ObjectIdentifier>()
    private var result: Int32?

    func run() -> Int32 {
        central = CBCentralManager(delegate: self, queue: nil)
        let deadline = Date().addingTimeInterval(30)
        while result == nil && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        central.stopScan()
        if let printer {
            central.cancelPeripheralConnection(printer)
        }
        if let result { return result }
        return fail("Timed out waiting for Pixra P30 Pro GATT discovery. Check that the printer is powered on, nearby, and available for a Bluetooth connection.")
    }

    private func fail(_ message: String) -> Int32 {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        return 1
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .poweredOn:
            print("Scanning for Pixra P30 Pro…")
            central.scanForPeripherals(withServices: nil)
        case .unknown, .resetting:
            break
        case .unauthorized:
            result = fail("macOS denied Bluetooth access. Run from an interactive Terminal and check System Settings > Privacy & Security > Bluetooth.")
        case .poweredOff:
            result = fail("Turn on Bluetooth and run discovery again.")
        default:
            result = fail("Bluetooth is unavailable (Core Bluetooth state \(central.state.rawValue)).")
        }
    }

    func centralManager(
        _ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any], rssi RSSI: NSNumber
    ) {
        let names = [advertisementData[CBAdvertisementDataLocalNameKey] as? String, peripheral.name]
        guard printer == nil, names.contains(where: { $0?.caseInsensitiveCompare("Pixra P30 Pro") == .orderedSame }) else {
            return
        }
        central.stopScan()
        printer = peripheral
        peripheral.delegate = self
        print("Found Pixra P30 Pro. Discovering services and characteristic properties…")
        central.connect(peripheral)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices(nil)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        result = fail("Printer connection failed: \(error?.localizedDescription ?? "unknown error")")
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if result == nil {
            result = fail("Printer disconnected during discovery: \(error?.localizedDescription ?? "connection closed")")
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let services = peripheral.services, !services.isEmpty, error == nil else {
            result = fail("No GATT services discovered: \(error?.localizedDescription ?? "empty service list")")
            return
        }
        pendingServices = Set(services.map(ObjectIdentifier.init))
        for service in services {
            peripheral.discoverCharacteristics(nil, for: service)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard let characteristics = service.characteristics, error == nil else {
            result = fail("Discovery failed for \(service.uuid): \(error?.localizedDescription ?? "missing characteristic list")")
            return
        }
        print("Service \(service.uuid.uuidString)")
        for characteristic in characteristics {
            let flags: [(CBCharacteristicProperties, String)] = [
                (.read, "read"), (.write, "write"), (.writeWithoutResponse, "writeWithoutResponse"),
                (.notify, "notify"), (.indicate, "indicate")
            ]
            let properties = flags.filter { characteristic.properties.contains($0.0) }.map(\.1)
            print("  \(characteristic.uuid.uuidString) \(properties.joined(separator: ", ")) (0x\(String(characteristic.properties.rawValue, radix: 16)))")
        }
        pendingServices.remove(ObjectIdentifier(service))
        if pendingServices.isEmpty {
            result = 0
        }
    }
}

exit(PixraDiscovery().run())
