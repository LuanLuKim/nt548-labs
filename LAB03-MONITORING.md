# Bài thực hành 03 — Giám sát ứng dụng microservices trên Kubernetes

## Kiến trúc hệ thống

```text
Namespace lab03
  Frontend ──→ Catalog (/products, /metrics)
      └──────→ Orders (/orders)

Namespace monitoring
  Prometheus ── ServiceMonitor ──→ Catalog (/metrics)
  Grafana ── truy vấn ──→ Prometheus
  Prometheus ──→ Alertmanager ──→ Slack và Gmail

Trình duyệt ── HTTPS ──→ Cilium Ingress ──→ Ba giao diện giám sát
```

Lab chạy trên cluster kind `nt548`, Kubernetes 1.36.4 và Cilium 1.20.5. Chart kube-prometheus-stack 96.2.1 triển khai hệ thống giám sát.

## Triển khai

Mở PowerShell trên Windows đã cài Docker Desktop, kind, kubectl và Helm. Lấy mã nguồn từ repo:

```powershell
git clone https://github.com/LuanLuKim/nt548-labs.git
cd nt548-labs/lab03
```

Thực hiện lần lượt các bước trong [README Lab 03](lab03/README.md#1-chuẩn-bị-môi-trường):

1. Tạo cluster kind, cài Cilium, build image và triển khai frontend, catalog, orders.
2. Cài kube-prometheus-stack bằng Helm, tạo ServiceMonitor và PrometheusRule, nạp dashboard qua ConfigMap.
3. Cài cert-manager, tạo ClusterIssuer self-signed và Ingress TLS.
4. Kiểm tra metrics, dashboard, cấu hình Alertmanager và tạo lỗi HTTP 503 để thử gửi cảnh báo.

| Thành phần | File cấu hình |
|---|---|
| Cluster và Cilium | [kind-config.yaml](lab03/kind-config.yaml), [cilium-values.yaml](lab03/cilium-values.yaml) |
| Helm | [values.yaml](lab03/values.yaml) |
| ServiceMonitor | [service-monitor.yaml](lab03/service-monitor.yaml) |
| HTTPS | [monitoring-ingress.yaml](lab03/monitoring-ingress.yaml) |
| Cảnh báo | [prometheus-rules.yaml](lab03/prometheus-rules.yaml), [alertmanager-config.example.yaml](lab03/alertmanager-config.example.yaml), [alertmanager-secret.example.yaml](lab03/alertmanager-secret.example.yaml) |
| Dashboard | [catalog.json](lab03/dashboards/catalog.json), [kubernetes.json](lab03/dashboards/kubernetes.json), [kustomization.yaml](lab03/dashboards/kustomization.yaml) |

## Kiểm tra kết quả và ảnh minh chứng

### Câu 1 — Triển khai Helm

```powershell
helm --kube-context kind-nt548 -n monitoring list
kubectl --context kind-nt548 -n monitoring get pods
kubectl --context kind-nt548 -n lab03 get deploy,pods,svc
```

Chụp release `monitoring` ở trạng thái `deployed` với phiên bản chart 96.2.1, sáu Pod giám sát Running và ba dịch vụ ứng dụng Ready.

### Câu 2 — HTTPS qua Cilium

```powershell
kubectl --context kind-nt548 -n monitoring get ingress,certificate
kubectl --context kind-nt548 get clusterissuer lab03-selfsigned
```

Ba Certificate ở trạng thái Ready. Mở từng địa chỉ và chụp giao diện kèm thanh địa chỉ HTTPS:

- Grafana — https://grafana.lab03.localhost:18443
- Prometheus — https://prometheus.lab03.localhost:18443
- Alertmanager — https://alertmanager.lab03.localhost:18443

### Câu 3 — ServiceMonitor

Mở **Status → Target health** trong Prometheus, lọc theo `catalog`. Target phải là UP với endpoint `/metrics`. Truy vấn `up{namespace="lab03",service="catalog"}` trả về 1. Lưu ảnh kết quả truy vấn hoặc trang Targets.

### Câu 4 — Luật cảnh báo và thông báo

PrometheusRule `lab03-alerts` định nghĩa ba luật:

| Tên luật | Mức độ | Điều kiện |
|---|---|---|
| Lab03CatalogDown | Critical | Catalog không thu thập được trong 45 giây |
| Lab03CatalogHigh5xx | Warning | Tỷ lệ HTTP 5xx vượt 20% liên tục trong 30 giây |
| Lab03NodeHighCPU | Warning | CPU node vượt 90% liên tục trong 2 phút |

Thực hiện [bài thử HTTP 503](lab03/README.md#kiểm-thử-cảnh-báo). Chụp Prometheus Alerts ở trạng thái Firing, cảnh báo tương ứng trong Alertmanager, thông báo FIRING và RESOLVED trên Slack, Gmail.

Thông tin xác thực được lưu trong Kubernetes Secret. Dùng các file mẫu để cấu hình, giữ webhook Slack và Gmail App Password trong file local được Git bỏ qua.

### Câu 5 — Dashboard Grafana

```powershell
kubectl --context kind-nt548 -n monitoring get configmap lab03-grafana-dashboards
```

- **NT548 · Kubernetes:** CPU, RAM, số lượng Pod và trạng thái Pod với bộ lọc namespace `lab03`.
- **NT548 · Catalog:** request rate, tỷ lệ HTTP 5xx, độ trễ p95 và số replica sẵn sàng.

Mở từng dashboard, tạo lưu lượng bằng cách tải lại frontend rồi chụp bốn panel có dữ liệu. Hai dashboard được khai báo bằng JSON và nạp qua ConfigMap.

## Thu hồi tài nguyên

Dừng port-forward bằng Ctrl+C. Xóa cluster khi đã hoàn thành và lưu minh chứng, với điều kiện cluster nt548 được tạo riêng cho Lab 03:

```powershell
kind delete cluster --name nt548
```

Xóa cluster cũng xóa dữ liệu giám sát bên trong.
