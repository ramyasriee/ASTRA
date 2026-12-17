import { DashboardPage } from './pages/DashboardPage'
import { DriverPage, driverShipmentId } from './pages/DriverPage'

export default function App() {
  const shipmentId = driverShipmentId()
  return shipmentId ? <DriverPage shipmentId={shipmentId} /> : <DashboardPage />
}
